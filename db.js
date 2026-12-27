// ============================================
// db.js — Connexion MongoDB
// ============================================
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/rpmanager';

async function connectDB() {
  await mongoose.connect(MONGODB_URI);
  // Jamais l'adresse complète : elle contient le mot de passe de la base.
  console.log(`[DB] Connecté à MongoDB — base « ${mongoose.connection.name} »`);
}

module.exports = { connectDB, MONGODB_URI };
