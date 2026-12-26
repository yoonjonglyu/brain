import React from 'react';
import ReactDOM from 'react-dom/client';
import 'asharyu-design-token/index.css';
import 'asharyu-design-react/styles.css';
import './styles/site.css';
import App from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
