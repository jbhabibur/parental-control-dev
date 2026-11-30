import axios from 'axios';
import { SERVER_URL } from '@env';

const apiClient = axios.create({
  baseURL: `${SERVER_URL}/api`,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export default apiClient;