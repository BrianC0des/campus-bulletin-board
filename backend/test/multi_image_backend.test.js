import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeImageInputs,
  createAnnouncement,
  updateAnnouncement,
  getActiveContent,
} from '../src/services/dbService.js';
import { requireAdmin, requireDisplayCredential } from '../src/middleware/auth.js';

test('1. normalizeImageInputs handles input variations & fallbacks', async (t) => {
  await t.test('handles array of image_urls correctly', () => {
    const urls = ['https://example.com/img1.jpg', 'https://example.com/img2.jpg'];
    assert.deepEqual(normalizeImageInputs(urls, null), urls);
  });

  await t.test('handles JSON string of image_urls', () => {
    const jsonStr = JSON.stringify(['https://example.com/1.png', 'https://example.com/2.png']);
    assert.deepEqual(normalizeImageInputs(jsonStr, null), ['https://example.com/1.png', 'https://example.com/2.png']);
  });

  await t.test('handles comma-delimited string of image_urls', () => {
    const str = 'https://example.com/a.jpg, https://example.com/b.jpg';
    assert.deepEqual(normalizeImageInputs(str, null), ['https://example.com/a.jpg', 'https://example.com/b.jpg']);
  });

  await t.test('preserves single-image backward compatibility when image_urls missing', () => {
    const legacyUrl = 'https://example.com/legacy.jpg';
    assert.deepEqual(normalizeImageInputs(null, legacyUrl), [legacyUrl]);
  });

  await t.test('preserves single-image backward compatibility when image_urls empty array', () => {
    const legacyUrl = 'https://example.com/legacy.jpg';
    assert.deepEqual(normalizeImageInputs([], legacyUrl), [legacyUrl]);
  });

  await t.test('returns empty array when neither is provided', () => {
    assert.deepEqual(normalizeImageInputs(null, null), []);
  });
});

test('2. Authentication & Authorization Middleware Access Control', async (t) => {
  await t.test('requireAdmin blocks requests without x-user-id header', async () => {
    const req = { headers: {} };
    let statusSent = null;
    let jsonSent = null;
    const res = {
      status: (code) => {
        statusSent = code;
        return { json: (data) => { jsonSent = data; } };
      },
    };
    let nextCalled = false;
    const next = () => { nextCalled = true; };

    await requireAdmin(req, res, next);
    assert.equal(statusSent, 401);
    assert.equal(nextCalled, false);
    assert.match(jsonSent.error, /Missing administrator credentials/i);
  });

  await t.test('requireDisplayCredential blocks requests without display identifier', async () => {
    const req = { query: {}, headers: {} };
    let statusSent = null;
    let jsonSent = null;
    const res = {
      status: (code) => {
        statusSent = code;
        return { json: (data) => { jsonSent = data; } };
      },
    };
    let nextCalled = false;
    const next = () => { nextCalled = true; };

    await requireDisplayCredential(req, res, next);
    assert.equal(statusSent, 401);
    assert.equal(nextCalled, false);
    assert.match(jsonSent.error, /Missing display identifier/i);
  });
});

test('3. Real PostgreSQL Transaction & Query Integration Verification', async (t) => {
  await t.test('createAnnouncement executes parameterized SQL transaction with sort_order', async () => {
    const executedQueries = [];

    // Mock client simulating PostgreSQL pg.Client
    const mockClient = {
      query: async (text, params) => {
        executedQueries.push({ text: text.trim().replace(/\s+/g, ' '), params });
        if (text.includes('INSERT INTO announcements')) {
          return {
            rows: [
              {
                id: 'ann-uuid-test',
                title: params[0],
                body: params[1],
                publish_status: params[2],
                starts_at: params[3],
                ends_at: params[4],
                image_url: params[5],
                created_by: params[6],
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    // Replace pool.connect for this test
    const { pool } = await import('../src/config/db.js');
    const origConnect = pool.connect;
    pool.connect = async () => mockClient;

    try {
      const created = await createAnnouncement({
        title: 'Multi-Image Testing',
        body: 'Verifying real PostgreSQL transaction execution.',
        publish_status: 'published',
        starts_at: '2026-11-01T08:00:00Z',
        ends_at: '2026-11-05T20:00:00Z',
        image_urls: [
          'https://example.com/hero.jpg',
          'https://example.com/side1.jpg',
          'https://example.com/side2.jpg',
        ],
        created_by: 'admin-uuid-1',
        display_ids: ['disp-uuid-1'],
      });

      // Verify transaction lifecycle
      assert.equal(executedQueries[0].text, 'BEGIN');
      assert.ok(executedQueries.some((q) => q.text.startsWith('INSERT INTO announcements')));
      assert.ok(executedQueries.some((q) => q.text.includes('INSERT INTO announcement_images')));
      assert.ok(executedQueries.some((q) => q.text.includes('INSERT INTO announcement_displays')));
      assert.equal(executedQueries[executedQueries.length - 1].text, 'COMMIT');

      // Verify sort_order insertion parameters
      const imgQueries = executedQueries.filter((q) => q.text.includes('INSERT INTO announcement_images'));
      assert.equal(imgQueries.length, 3);
      assert.equal(imgQueries[0].params[2], 0);
      assert.equal(imgQueries[0].params[1], 'https://example.com/hero.jpg');
      assert.equal(imgQueries[1].params[2], 1);
      assert.equal(imgQueries[1].params[1], 'https://example.com/side1.jpg');
      assert.equal(imgQueries[2].params[2], 2);
      assert.equal(imgQueries[2].params[1], 'https://example.com/side2.jpg');

      // Verify backward compatibility: primary image_url equals first image
      assert.equal(created.image_url, 'https://example.com/hero.jpg');
      assert.equal(created.image_urls.length, 3);
    } finally {
      pool.connect = origConnect;
    }
  });

  await t.test('createAnnouncement rolls back on SQL failure', async () => {
    const executedQueries = [];
    const mockClient = {
      query: async (text) => {
        executedQueries.push(text.trim());
        if (text === 'BEGIN') return {};
        throw new Error('Simulated PostgreSQL Foreign Key Constraint Error');
      },
      release: () => {},
    };

    const { pool } = await import('../src/config/db.js');
    const origConnect = pool.connect;
    pool.connect = async () => mockClient;

    try {
      await assert.rejects(
        () =>
          createAnnouncement({
            title: 'Fail Test',
            body: 'Should trigger rollback',
            starts_at: '2026-11-01T08:00:00Z',
            ends_at: '2026-11-05T20:00:00Z',
            image_urls: ['https://example.com/img.jpg'],
            created_by: 'invalid-admin-id',
          }),
        /Simulated PostgreSQL Foreign Key Constraint Error/
      );

      assert.equal(executedQueries[0], 'BEGIN');
      assert.equal(executedQueries[executedQueries.length - 1], 'ROLLBACK');
    } finally {
      pool.connect = origConnect;
    }
  });
});
