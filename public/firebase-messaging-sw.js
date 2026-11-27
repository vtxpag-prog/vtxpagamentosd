/* global firebase, importScripts, self, clients */
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyDxpkS6Iam_Ic09eu6sC_A2OYj5sztRkJ4',
  authDomain: 'fair-library-sc70r.firebaseapp.com',
  projectId: 'fair-library-sc70r',
  storageBucket: 'fair-library-sc70r.firebasestorage.app',
  messagingSenderId: '605584895532',
  appId: '1:605584895532:web:54a3f645cf080e423aeb89',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title =
    payload?.notification?.title ||
    payload?.data?.titulo ||
    'Vortex Pagamentos & VTXMais';
  const body =
    payload?.notification?.body ||
    payload?.data?.mensagem ||
    'Nova atualização na sua conta Vortex.';

  const options = {
    body,
    icon: '/assets/aistudio/Gemini_Generated_Image_qbjv2cqbjv2cqbjv_e5ebcb25.png',
    badge: '/assets/aistudio/Gemini_Generated_Image_qbjv2cqbjv2cqbjv_e5ebcb25.png',
    tag: payload?.data?.notificacao_id || 'vortex-fcm',
    data: payload?.data || {},
  };

  return self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow('/');
      }
      return undefined;
    })
  );
});
