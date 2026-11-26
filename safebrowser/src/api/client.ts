import axios from 'axios';
import * as Keychain from 'react-native-keychain';

const API_BASE_URL = 'http://localhost:5000/api';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Automatically attach Parent JWT token to authenticated requests
apiClient.interceptors.request.use(async config => {
  try {
    const credentials = await Keychain.getGenericPassword();
    if (credentials && credentials.password) {
      config.headers.Authorization = `Bearer ${credentials.password}`;
    }
  } catch {
    // Keychain access unavailable
  }
  return config;
});

export default apiClient;
