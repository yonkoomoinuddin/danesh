const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());

app.get('/', (req, res) => {
  res.send('HSTU Strangers Real-Time Server is running!');
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*', // প্রোডাকশনে আপনার Netlify URL দিন: 'https://hstustrangers.netlify.app'
    methods: ['GET', 'POST']
  }
});

// রিয়েল-টাইম ফিল্টার: ফোন নম্বর, স্টুডেন্ট আইডি, লিংক, ইমেইল, @handle এবং গালিগালাজ
const badWords = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'pussy', 'motherfucker',
  'madarchod', 'magi', 'khanki', 'bal', 'choda', 'chudi', 'bara', 'harami', 'shala',
  'মাগি', 'খানকি', 'চোদা', 'চুদি', 'বাল', 'মাদারচোদ', 'বাড়া', 'হারামি'
];

function sanitizeMessage(text) {
  if (!text || typeof text !== 'string') return { clean: '', flagged: false };
  let clean = text.trim();
  let flagged = false;

  // ফোন নম্বর (BD & general)
  const phoneRegex = /(\+?880|0)?1[3-9]\d{8}|\b\d{10,13}\b/g;
  if (phoneRegex.test(clean)) { clean = clean.replace(phoneRegex, '***'); flagged = true; }

  // 7-8 ডিজিটের স্টুডেন্ট আইডি
  const idRegex = /\b\d{7,8}\b/g;
  if (idRegex.test(clean)) { clean = clean.replace(idRegex, '***'); flagged = true; }

  // ইমেইল, লিংক, @handle
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  if (emailRegex.test(clean)) { clean = clean.replace(emailRegex, '***'); flagged = true; }

  const urlRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)|(facebook\.com|fb\.com|instagram\.com|t\.me|wa\.me)[^\s]*/gi;
  if (urlRegex.test(clean)) { clean = clean.replace(urlRegex, '***'); flagged = true; }

  const handleRegex = /@[a-zA-Z0-9._-]+/g;
  if (handleRegex.test(clean)) { clean = clean.replace(handleRegex, '***'); flagged = true; }

  // গালিগালাজ ফিল্টার
  badWords.forEach(word => {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    if (regex.test(clean)) {
      clean = clean.replace(regex, '***');
      flagged = true;
    } else if (clean.includes(word)) {
      // বাংলা শব্দের জন্য
      clean = clean.split(word).join('***');
      flagged = true;
    }
  });

  return { clean, flagged };
}

let waitingQueue = [];
const partners = new Map(); // socket.id -> partner socket.id

function broadcastOnlineCount() {
  io.emit('online_count', io.engine.clientsCount);
}

function unpair(socket) {
  const partnerId = partners.get(socket.id);
  if (partnerId) {
    const partnerSocket = io.sockets.sockets.get(partnerId);
    if (partnerSocket) {
      partnerSocket.emit('partner_left');
    }
    partners.delete(partnerId);
    partners.delete(socket.id);
  }
  waitingQueue = waitingQueue.filter(id => id !== socket.id);
}

function tryMatch(socket) {
  // কিউ থেকে অফলাইন বা নিজের আইডি সরানো
  waitingQueue = waitingQueue.filter(id => id !== socket.id && io.sockets.sockets.has(id));

  if (waitingQueue.length > 0) {
    const partnerId = waitingQueue.shift();
    const partnerSocket = io.sockets.sockets.get(partnerId);

    if (partnerSocket && partnerSocket.id !== socket.id) {
      partners.set(socket.id, partnerSocket.id);
      partners.set(partnerSocket.id, socket.id);

      socket.emit('matched');
      partnerSocket.emit('matched');
      return;
    }
  }

  // কেউ না থাকলে ওয়েটিং কিউতে রাখা (কোনো বট নয়!)
  if (!waitingQueue.includes(socket.id)) {
    waitingQueue.push(socket.id);
  }
  socket.emit('waiting');
}

io.on('connection', (socket) => {
  broadcastOnlineCount();

  socket.on('find_stranger', () => {
    unpair(socket);
    tryMatch(socket);
  });

  socket.on('send_message', (msg) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;

    const { clean, flagged } = sanitizeMessage(msg);
    if (!clean) return;

    // নিজের কাছে এবং পার্টনারের কাছে ফিল্টার করা মেসেজ পাঠানো
    socket.emit('message_sent', { text: clean, flagged });
    const partnerSocket = io.sockets.sockets.get(partnerId);
    if (partnerSocket) {
      partnerSocket.emit('receive_message', { text: clean });
    }
  });

  socket.on('typing', () => {
    const partnerId = partners.get(socket.id);
    if (partnerId) {
      const partnerSocket = io.sockets.sockets.get(partnerId);
      if (partnerSocket) partnerSocket.emit('partner_typing');
    }
  });

  socket.on('leave_chat', () => {
    unpair(socket);
  });

  socket.on('disconnect', () => {
    unpair(socket);
    setTimeout(broadcastOnlineCount, 100);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`HSTU Strangers server listening on port ${PORT}`);
});