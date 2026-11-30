import axios from 'axios';
import { SERVER_URL } from '@env';

// Normalize base URL so appending /api never results in /api/api.
const normalizedServerUrl = String(SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const apiClient = axios.create({
  baseURL: `${normalizedServerUrl}/api`,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export default apiClient;