// Firebase web app settings. These are public by design; the camp code and the
// security rules (firestore.rules) are what protect the board.
window.STAND_CHECK_CONFIG = {
  apiKey: "AIzaSyD8DimIFMl-44jONbR4jmlRfBm16PGt2s4",
  authDomain: "stand-check.firebaseapp.com",
  projectId: "stand-check",
  storageBucket: "stand-check.firebasestorage.app",
  messagingSenderId: "306050466235",
  appId: "1:306050466235:web:bca8f83ff55a16b143049e"
};
// Address of the alert helper (the Worker in /alerts).
window.STAND_CHECK_ALERTS = "https://stand-check-alerts.9tsw9rwfc2.workers.dev";
