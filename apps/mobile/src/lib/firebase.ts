// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCRfTWa5joTHFoDPvjziT71u209wf2A_SQ",
  authDomain: "wibezhackathon.firebaseapp.com",
  projectId: "wibezhackathon",
  storageBucket: "wibezhackathon.firebasestorage.app",
  messagingSenderId: "289607347225",
  appId: "1:289607347225:web:e60109cec3e3dcf81a0e88",
  measurementId: "G-6G36M8SDX2"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);