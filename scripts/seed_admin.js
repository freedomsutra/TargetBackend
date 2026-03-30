#!/usr/bin/env node

/**
 * One-time admin bootstrap seed script
 * Run from BackEnd folder:
 *   node scripts/seed_admin.js --fullName "Admin Name" --email admin@targetclasses.in --phone "+911234567890" --password "StrongPassword123!"
 *
 * For CI/automation, set env vars:
 *   ADMIN_FULL_NAME, ADMIN_EMAIL, ADMIN_PHONE, ADMIN_PASSWORD
 *
 * Safety:
 * - Does not overwrite an existing admin by email/phone.
 * - Creates a profiles row with role="admin" and a matching admins row.
 */

require('dotenv').config();

const { query, transaction } = require('../config/database');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const rawArgs = process.argv.slice(2);
const parseArg = (flag) => {
  const idx = rawArgs.indexOf(flag);
  if (idx === -1 || idx + 1 >= rawArgs.length) return undefined;
  return rawArgs[idx + 1];
};

const fullName = parseArg('--fullName') || process.env.ADMIN_FULL_NAME;
const email = parseArg('--email') || process.env.ADMIN_EMAIL;
const phone = parseArg('--phone') || process.env.ADMIN_PHONE;
const password = parseArg('--password') || process.env.ADMIN_PASSWORD;

const fail = (message) => {
  console.error('❌', message);
  process.exit(1);
};

if (!fullName || !email || !phone || !password) {
  fail('Missing required input. Provide fullName, email, phone, password via flags or env vars.');
}

const run = async () => {
  try {
    // Require valid role insertion path through script only;
    // public register route only allows student|teacher|parent.
    const { rows: existing } = await query(
      'SELECT id, role FROM profiles WHERE email = ? OR phone = ?',
      [email, phone]
    );

    if (existing.length > 0) {
      const user = existing[0];
      if (user.role === 'admin') {
        console.log(`✅ Admin already exists (id=${user.id}, role=admin). No changes made.`);
        process.exit(0);
      }
      fail(`A profile already exists with this email or phone (role=${user.role}). Refuse to upgrade to admin automatically.`);
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const profileId = crypto.randomUUID();
    const adminId = crypto.randomUUID();

    await transaction(async (conn) => {
      await conn.execute(
        'INSERT INTO profiles (id, full_name, email, phone, password, role, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [profileId, fullName, email, phone, hashedPassword, 'admin', true]
      );

      await conn.execute(
        'INSERT INTO admins (id, profile_id, permissions) VALUES (?, ?, ?)',
        [adminId, profileId, JSON.stringify({ all_access: true })]
      );
    });

    console.log('✅ Admin created successfully');
    console.log(` - profile id: ${profileId}`);
    console.log(` - admin id: ${adminId}`);
    process.exit(0);
  } catch (error) {
    console.error('❌ Seed admin creation failed:', error.message || error);
    process.exit(1);
  }
};

run();
