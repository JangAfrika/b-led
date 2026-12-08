// v1.10 Push notifications: the Firebase web app settings. These values are public by design (Firebase says so);
// the secret service-account key is NOT here: it lives only on the server, in the Apps Script property FCM_SERVICE_ACCOUNT.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAlxp2zEh_KfzBopNEjGi7RwQakC1tZ1eE',
  authDomain: 'jangafrika-13cc2.firebaseapp.com',
  projectId: 'jangafrika-13cc2',
  storageBucket: 'jangafrika-13cc2.firebasestorage.app',
  messagingSenderId: '1045761535833',
  appId: '1:1045761535833:web:38d5857c1d23465e9ee648'
};

// Firebase console → Project settings → Cloud Messaging → Web Push certificates → "Key pair" (starts with B…).
// Paste it between the quotes. Until it is filled in, the "Turn on notifications" button explains what is missing.
export const VAPID_KEY = 'BMqHM6Pn8Bbm-ZuloibGiPSjzqLWEIZTJONx0LTg0Jtz7g8SJTcOFZzVi5dx0tUYTkTabUFCNPJLvGcrUszXrq0';
