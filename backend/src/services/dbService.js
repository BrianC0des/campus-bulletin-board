import { pool, query } from '../config/db.js';

/**
 * Normalizes input image_urls and image_url parameters into an ordered string array.
 */
export function normalizeImageInputs(imageUrls, imageUrl) {
  let urls = [];
  if (Array.isArray(imageUrls)) {
    urls = imageUrls.filter((u) => typeof u === 'string' && u.trim().length > 0);
  } else if (typeof imageUrls === 'string' && imageUrls.trim()) {
    try {
      const parsed = JSON.parse(imageUrls);
      if (Array.isArray(parsed)) {
        urls = parsed.filter((u) => typeof u === 'string' && u.trim().length > 0);
      }
    } catch {
      urls = imageUrls.split(',').map((u) => u.trim()).filter(Boolean);
    }
  }

  // Fallback to legacy single image_url if imageUrls was not provided or empty
  if (urls.length === 0 && imageUrl && typeof imageUrl === 'string' && imageUrl.trim()) {
    urls = [imageUrl.trim()];
  }

  return urls;
}

/**
 * Persists an announcement and its ordered images within a PostgreSQL transaction.
 */
export async function createAnnouncement({
  title,
  body,
  publish_status = 'draft',
  starts_at,
  ends_at,
  image_urls = [],
  image_url = null,
  created_by,
  display_ids = [],
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const urls = normalizeImageInputs(image_urls, image_url);
    const primaryImageUrl = urls.length > 0 ? urls[0] : (image_url || null);

    const insertAnnSql = `
      INSERT INTO announcements (
        title, body, publish_status, starts_at, ends_at, image_url, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, title, body, publish_status, starts_at, ends_at, image_url, created_by, created_at, updated_at
    `;
    const annResult = await client.query(insertAnnSql, [
      title,
      body,
      publish_status,
      starts_at,
      ends_at,
      primaryImageUrl,
      created_by,
    ]);

    const announcement = annResult.rows[0];

    // Insert normalized images with sort_order
    if (urls.length > 0) {
      for (let i = 0; i < urls.length; i++) {
        await client.query(
          `INSERT INTO announcement_images (announcement_id, image_url, sort_order)
           VALUES ($1, $2, $3)`,
          [announcement.id, urls[i], i]
        );
      }
    }

    // Assign to physical displays if provided
    if (Array.isArray(display_ids) && display_ids.length > 0) {
      for (const displayId of display_ids) {
        await client.query(
          `INSERT INTO announcement_displays (announcement_id, display_id, assigned_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (announcement_id, display_id) DO NOTHING`,
          [announcement.id, displayId, created_by]
        );
      }
    }

    await client.query('COMMIT');
    announcement.image_urls = urls;
    return announcement;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Updates an announcement, atomic re-synchronization of ordered images, and display links.
 */
export async function updateAnnouncement(id, updateData) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const checkRes = await client.query(
      'SELECT id, image_url FROM announcements WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    if (checkRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const current = checkRes.rows[0];
    const hasImageUpdates = 'image_urls' in updateData || 'image_url' in updateData;
    let urls = null;

    if (hasImageUpdates) {
      urls = normalizeImageInputs(updateData.image_urls, updateData.image_url);
    }

    const fields = [];
    const values = [];
    let idx = 1;

    ['title', 'body', 'publish_status', 'starts_at', 'ends_at'].forEach((col) => {
      if (col in updateData) {
        fields.push(`${col} = $${idx++}`);
        values.push(updateData[col]);
      }
    });

    if (hasImageUpdates) {
      fields.push(`image_url = $${idx++}`);
      values.push(urls.length > 0 ? urls[0] : (updateData.image_url || null));
    }

    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);

    const updateSql = `
      UPDATE announcements
      SET ${fields.join(', ')}
      WHERE id = $${idx}
      RETURNING id, title, body, publish_status, starts_at, ends_at, image_url, created_by, created_at, updated_at
    `;

    const res = await client.query(updateSql, values);
    const updatedAnnouncement = res.rows[0];

    // Synchronize announcement_images if provided
    if (hasImageUpdates) {
      await client.query('DELETE FROM announcement_images WHERE announcement_id = $1', [id]);
      if (urls && urls.length > 0) {
        for (let i = 0; i < urls.length; i++) {
          await client.query(
            `INSERT INTO announcement_images (announcement_id, image_url, sort_order)
             VALUES ($1, $2, $3)`,
            [id, urls[i], i]
          );
        }
      }
      updatedAnnouncement.image_urls = urls;
    } else {
      // Fetch existing image_urls
      const imgRes = await client.query(
        'SELECT image_url FROM announcement_images WHERE announcement_id = $1 ORDER BY sort_order ASC',
        [id]
      );
      if (imgRes.rows.length > 0) {
        updatedAnnouncement.image_urls = imgRes.rows.map((r) => r.image_url);
      } else {
        updatedAnnouncement.image_urls = updatedAnnouncement.image_url ? [updatedAnnouncement.image_url] : [];
      }
    }

    // Sync displays if display_ids passed
    if (Array.isArray(updateData.display_ids)) {
      await client.query('DELETE FROM announcement_displays WHERE announcement_id = $1', [id]);
      for (const dId of updateData.display_ids) {
        await client.query(
          `INSERT INTO announcement_displays (announcement_id, display_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [id, dId]
        );
      }
    }

    await client.query('COMMIT');
    return updatedAnnouncement;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves active content for physical display boards with ordered image_urls.
 */
export async function getActiveContent(displayId = null) {
  let displayInfo = null;

  if (displayId) {
    const dispRes = await query(
      'SELECT id, name, location, rotation_seconds, is_paired, is_online FROM displays WHERE id = $1',
      [displayId]
    );
    if (dispRes.rows.length > 0) {
      displayInfo = dispRes.rows[0];
    }
  }

  const sql = `
    SELECT 
      a.id,
      a.title,
      a.body,
      a.starts_at,
      a.ends_at,
      a.image_url,
      COALESCE(
        (
          SELECT json_agg(ai.image_url ORDER BY ai.sort_order ASC)
          FROM announcement_images ai
          WHERE ai.announcement_id = a.id
        ),
        CASE 
          WHEN a.image_url IS NOT NULL AND a.image_url <> '' THEN json_build_array(a.image_url)
          ELSE '[]'::json
        END
      ) AS image_urls
    FROM announcements a
    ${
      displayId
        ? `JOIN announcement_displays ad ON a.id = ad.announcement_id
           WHERE ad.display_id = $1
             AND a.deleted_at IS NULL
             AND a.publish_status = 'published'
             AND CURRENT_TIMESTAMP >= a.starts_at
             AND CURRENT_TIMESTAMP < a.ends_at`
        : `WHERE a.deleted_at IS NULL
             AND a.publish_status = 'published'
             AND CURRENT_TIMESTAMP >= a.starts_at
             AND CURRENT_TIMESTAMP < a.ends_at`
    }
    ORDER BY a.starts_at ASC
  `;

  const params = displayId ? [displayId] : [];
  const res = await query(sql, params);

  return {
    display: displayInfo,
    rotationSeconds: displayInfo?.rotation_seconds || 10,
    announcements: res.rows.map((row) => ({
      ...row,
      image_urls: Array.isArray(row.image_urls) ? row.image_urls : [],
    })),
    serverTime: new Date().toISOString(),
  };
}
