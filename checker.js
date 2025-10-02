// telegram-wa-bot.js
const { Telegraf, Markup } = require('telegraf');
const { makeWASocket, useMultiFileAuthState, Browsers } = require("@whiskeysockets/baileys");
const pino = require("pino");
const QRCode = require("qrcode");
const fs = require('fs');

const bot = new Telegraf('7390288812:AAGsGZriy4dprHYmQoRUZltMCmvTUitpz4I');

const ADMIN_ID = 5624278091;
const ALLOWED_USERS_FILE = 'allowed_users.json';
const USER_STATS_FILE = 'user_stats.json';
let allowedUsers = loadAllowedUsers();
let userStats = loadUserStats();

let sock = null;
let isConnected = false;
const userStates = new Map();

// বাংলাদেশ টাইম ফরম্যাট
function getBangladeshTime() {
  const date = new Date();
  const offset = 6 * 60; // GMT+6
  const localTime = new Date(date.getTime() + offset * 60 * 1000);
  return localTime.toISOString().replace('T', ' ').split('.')[0] + ' +06';
}

// JSON ফাইল হ্যান্ডলিং (অ্যালাউড ইউজার)
function loadAllowedUsers() {
  if (fs.existsSync(ALLOWED_USERS_FILE)) {
    return JSON.parse(fs.readFileSync(ALLOWED_USERS_FILE, 'utf8'));
  }
  return {};
}

function saveAllowedUsers() {
  fs.writeFileSync(ALLOWED_USERS_FILE, JSON.stringify(allowedUsers, null, 2));
}

// JSON ফাইল হ্যান্ডলিং (ইউজার স্ট্যাটস)
function loadUserStats() {
  if (fs.existsSync(USER_STATS_FILE)) {
    return JSON.parse(fs.readFileSync(USER_STATS_FILE, 'utf8'));
  }
  return {};
}

function saveUserStats() {
  fs.writeFileSync(USER_STATS_FILE, JSON.stringify(userStats, null, 2));
}

// /start কমান্ড
bot.start((ctx) => {
  const userId = ctx.from.id.toString();
  const fullName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim() || ctx.from.username || 'Unknown';

  if (userId === ADMIN_ID.toString()) {
    return ctx.reply('✅ Welcome, Admin! You have full access. Send /connect to start.');
  }

  if (!allowedUsers[userId]) {
    allowedUsers[userId] = { name: fullName, allowed: false };
    saveAllowedUsers();

    bot.telegram.sendMessage(ADMIN_ID, `New user request:\nID: ${userId}\nName: ${fullName}`, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Approve', callback_data: `approve_${userId}` },
            { text: 'Reject', callback_data: `reject_${userId}` }
          ]
        ]
      }
    });
  }

  if (allowedUsers[userId]?.allowed) {
    ctx.reply('✅ Welcome! This bot checks Lal Baba numbers. Send /connect to start Server connection.');
  } else {
    ctx.reply('❌ Access denied. Waiting for admin approval.');
  }
});

// ইনলাইন কোয়েরি হ্যান্ডলার
bot.on('callback_query', async (ctx) => {
  const data = ctx.callbackQuery.data;
  const adminId = ctx.from.id.toString();

  if (adminId !== ADMIN_ID.toString()) {
    return ctx.answerCbQuery('You are not admin!');
  }

  if (data.startsWith('approve_') || data.startsWith('reject_') || data.startsWith('toggle_')) {
    let userId;
    if (data.startsWith('toggle_')) {
      userId = data.split('_')[1];
    } else {
      userId = data.split('_')[1];
    }

    if (!allowedUsers[userId]) {
      return ctx.answerCbQuery('User not found!');
    }

    if (data.includes('approve') || (data.includes('toggle') && !allowedUsers[userId].allowed)) {
      allowedUsers[userId].allowed = true;
      await bot.telegram.sendMessage(userId, '✅ Access approved by admin!');
      ctx.answerCbQuery('User approved.');
    } else {
      allowedUsers[userId].allowed = false;
      await bot.telegram.sendMessage(userId, '❌ Access revoked by admin.');
      ctx.answerCbQuery('User rejected/revoked.');
    }

    saveAllowedUsers();

    await ctx.editMessageReplyMarkup({
      inline_keyboard: [
        [
          { text: allowedUsers[userId].allowed ? 'Revoke' : 'Approve', callback_data: `toggle_${userId}` }
        ]
      ]
    });
  }
});

// /access_list কমান্ড
bot.command('access_list', async (ctx) => {
  const userId = ctx.from.id.toString();
  if (userId !== ADMIN_ID.toString()) {
    return ctx.reply('❌ You are not admin!');
  }

  if (Object.keys(allowedUsers).length === 0) {
    return ctx.reply('No users in the list.');
  }

  for (const [id, info] of Object.entries(allowedUsers)) {
    await ctx.reply(`User ID: ${id}\nName: ${info.name}\nStatus: ${info.allowed ? 'Allowed' : 'Denied'}`, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: info.allowed ? 'Revoke' : 'Approve', callback_data: `toggle_${id}` }
          ]
        ]
      }
    });
  }
});

// /stats কমান্ড (নতুন)
bot.command('stats', async (ctx) => {
  const userId = ctx.from.id.toString();
  if (userId !== ADMIN_ID.toString()) {
    return ctx.reply('❌ You are not admin!');
  }

  if (Object.keys(userStats).length === 0) {
    return ctx.reply('No user statistics available.');
  }

  for (const [id, info] of Object.entries(userStats)) {
    await ctx.reply(
      `User: ${info.name} (ID: ${id})\n` +
      `Total Checked: ${info.totalChecked}\n` +
      `Lal Baba: ${info.lalBaba}\n` +
      `Fresh, Unban First: ${info.freshUnban}\n` +
      `Last Checked: ${info.lastChecked || 'Never'}`
    );
  }
});

// /disconnect কমান্ড (নতুন)
bot.command('disconnect', async (ctx) => {
  checkAccess(ctx, async () => {
    if (sock) {
      sock.end('User requested disconnect');
      sock = null;
      isConnected = false;
      await ctx.reply('✅ Sever disconnected successfully! Send /connect to link a new account.');
    } else {
      await ctx.reply('No active connection to disconnect.');
    }
  });
});

// অ্যাক্সেস চেক
async function checkAccess(ctx, callback) {
  const userId = ctx.from.id.toString();
  if (userId === ADMIN_ID.toString() || allowedUsers[userId]?.allowed) {
    return callback();
  }
  ctx.reply('❌ Access denied. Contact admin for approval.');
}

// /connect কমান্ড
bot.command('connect', async (ctx) => {
  checkAccess(ctx, async () => {
    const chatId = ctx.chat.id;
    if (sock && isConnected) {
      ctx.reply('✅ Server already connected! Send /disconnect to unlink and link a new account.');
      return showPrompt(ctx);
    }

    ctx.reply('🔄 Connecting to Server...');
    try {
      const { state, saveCreds } = await useMultiFileAuthState("auth_info");
      sock = makeWASocket({
        auth: state,
        logger: pino({ level: "silent" }),
        browser: Browsers.ubuntu("Chrome"),
        printQRInTerminal: false
      });

      sock.ev.on("creds.update", saveCreds);

      sock.ev.on("connection.update", async (update) => {
        const { connection, qr } = update;
        if (qr) {
          const qrImage = await QRCode.toBuffer(qr, { width: 300 });
          await ctx.replyWithPhoto({ source: qrImage }, { caption: "🔶 Scan the QR code:" });
        }
        if (connection === "open") {
          isConnected = true;
          await ctx.reply("✅ Server connected!");
          await showPrompt(ctx);
        }
        if (connection === "close") {
          isConnected = false;
          await ctx.reply("❌ Connection closed. Send /connect again.");
          sock = null;
        }
      });
    } catch (err) {
      ctx.reply(`Error: ${err.message}`);
    }
  });
});

// প্রম্পট দেখানো
async function showPrompt(ctx) {
  const chatId = ctx.chat.id;
  userStates.set(chatId, { numbers: [], invalid: [] });
  await ctx.reply("Enter numbers on each line or paste a list. Send 'done' to start checking.");
}

// টেক্সট হ্যান্ডলার
bot.on('text', async (ctx) => {
  checkAccess(ctx, async () => {
    const chatId = ctx.chat.id;
    const text = ctx.message.text.trim();
    const state = userStates.get(chatId);

    if (!isConnected) {
      return ctx.reply("❌ Server not connected. Send /connect first.");
    }

    if (!state) {
      return showPrompt(ctx);
    }

    if (text.toLowerCase() === 'done') {
      if (state.invalid.length > 0) {
        await ctx.reply(`Skipped invalid numbers:\n${state.invalid.join('\n')}`);
      }
      await processNumbers(ctx, state.numbers);
      userStates.delete(chatId);
      return;
    }

    // নাম্বার এক্সট্রাক্ট করা
    const hits = extractNumbersFromLine(text);
    const invalidNumbers = text.match(/\+?\d+/g)?.filter(num => !hits.includes(num)) || [];

    if (hits.length > 0) {
      hits.forEach(h => state.numbers.push(h));
      if (invalidNumbers.length > 0) {
        invalidNumbers.forEach(n => state.invalid.push(n));
      }
      await ctx.reply(`Added ${hits.length} numbers. Total: ${state.numbers.length}${invalidNumbers.length > 0 ? `\nSkipped ${invalidNumbers.length} invalid numbers.` : ''}`);
    } else {
      if (invalidNumbers.length > 0) {
        invalidNumbers.forEach(n => state.invalid.push(n));
        await ctx.reply(`No valid numbers found. Skipped invalid: ${invalidNumbers.join(', ')}`);
      } else {
        await ctx.reply("No valid numbers found in this line. Continue or send 'done'.");
      }
    }
  });
});

// নাম্বার প্রসেস করা
async function processNumbers(ctx, numbers) {
  const userId = ctx.from.id.toString();
  const fullName = allowedUsers[userId]?.name || ctx.from.username || 'Unknown';
  const checkTime = getBangladeshTime();

  if (numbers.length === 0) {
    await ctx.reply("No valid numbers found. Start over with /connect.");
    return;
  }

  await ctx.reply(`\nFound ${numbers.length} valid numbers — starting check...\n`);

  const checkPromises = numbers.map(async (raw) => {
    const normalized = raw.replace(/\D/g, "");
    try {
      const [res] = await sock.onWhatsApp(normalized);
      if (res && res.exists) return { text: `${raw} => 🚫 Lal Baba`, isRegistered: true };
      else return { text: `${raw} ✅️ Fresh`, isRegistered: false };
    } catch {
      return { text: `${raw} => ⚠️ ERROR`, isRegistered: false };
    }
  });

  const results = await Promise.all(checkPromises);
  const registered = results.filter(r => r.isRegistered).map(r => r.text);
  const nonRegistered = results.filter(r => !r.isRegistered).map(r => r.text);

  // ইউজার স্ট্যাটিসটিক্স আপডেট
  if (!userStats[userId]) {
    userStats[userId] = {
      name: fullName,
      totalChecked: 0,
      lalBaba: 0,
      freshUnban: 0,
      lastChecked: null
    };
  }
  userStats[userId].totalChecked += numbers.length;
  userStats[userId].lalBaba += registered.length;
  userStats[userId].freshUnban += nonRegistered.length;
  userStats[userId].lastChecked = checkTime;
  saveUserStats();

  // অ্যাডমিনকে নোটিফাই
  await bot.telegram.sendMessage(
    ADMIN_ID,
    `User: ${fullName} (ID: ${userId})\n` +
    `Checked: ${numbers.length} numbers\n` +
    `Lal Baba: ${registered.length}\n` +
    `Fresh, Unban First: ${nonRegistered.length}\n` +
    `Checked At: ${checkTime}\n` +
    `Total Checked (All Time): ${userStats[userId].totalChecked}\n` +
    `Total Lal Baba: ${userStats[userId].lalBaba}\n` +
    `Total Fresh, Unban First: ${userStats[userId].freshUnban}`
  );

  const maxPerMessage = 100;

  if (registered.length > 0) {
    let response = "🚫 Lal Baba number:\n";
    for (let i = 0; i < registered.length; i += maxPerMessage) {
      const chunk = registered.slice(i, i + maxPerMessage);
      response = "🚫 Lal Baba number:\n" + chunk.join('\n');
      await ctx.reply(response);
    }
  } else {
    await ctx.reply("No Lal Baba numbers found.");
  }

  if (nonRegistered.length > 0) {
    let response = "\n";
    for (let i = 0; i < nonRegistered.length; i += maxPerMessage) {
      const chunk = nonRegistered.slice(i, i + maxPerMessage);
      response = "\n" + chunk.join('\n');
      await ctx.reply(response);
    }
  } else {
    await ctx.reply("No Fresh numbers found.");
  }

  await ctx.reply("\n🎉 Check completed! Send /connect for new numbers.");
}

// নাম্বার এক্সট্রাক্ট ফাংশন
function extractNumbersFromLine(line) {
  const cleaned = line.replace(/[^0-9+]/g, "");
  const found = cleaned.match(/\+[1-9]\d{8,13}\b/g); // শুধুমাত্র + দিয়ে শুরু এবং 10-14 ডিজিট
  return found ? found.filter(num => {
    const digits = num.replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 14; // ডিজিট চেক
  }) : [];
}

// বট লঞ্চ
bot.launch().then(() => {
  console.log("Bot started!");
}).catch(err => {
  console.error("Error starting bot:", err);
});

// Graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
