import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './index.css';
import './styles/dark-tokens.css';
import './styles/components/card-action-menu.css';
import './styles/components/modals.css';
import './styles/pages/displays.css';
import './styles/pages/announcements.css';
import './styles/pages/users.css';
import './styles/pages/settings.css';
// Shared dark-admin design standard (badges, buttons, dividers, focus).
import './styles/components/standard.css';
// Responsive shell and cross-page layout fixes must load after every page stylesheet.
import './styles/responsive.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
