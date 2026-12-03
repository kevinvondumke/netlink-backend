require('ts-node/register/transpile-only');

const { config } = require('dotenv');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcrypt');

const result = config({ path: '.env.test', override: true, quiet: true });
if (result.error) {
  throw new Error('Could not load .env.test from the project directory.');
}

let databaseUrl;
try {
  databaseUrl = new URL(process.env.DATABASE_URL);
} catch {
  throw new Error('The test database URL is missing or invalid.');
}

if (
  !['postgres:', 'postgresql:'].includes(databaseUrl.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== '/netlink_test' ||
  databaseUrl.searchParams.has('host') ||
  databaseUrl.searchParams.has('hostaddr')
) {
  throw new Error('The seed requires a local PostgreSQL database named netlink_test.');
}

const { PrismaClient } = require('../src/config/generated/client');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const prefix = 'week14-seed';
const userId = (number) => `${prefix}-user-${number}`;
const postId = (number) => `${prefix}-post-${number}`;
const chatId = (number) => `${prefix}-chat-${number}`;
const createdAt = (number) => new Date(Date.UTC(2026, 0, 1) + number * 1000);

async function main() {
  const password = await bcrypt.hash('NetlinkSeed123!', 10);
  const users = Array.from({ length: 100 }, (_, i) => ({
    id: userId(i), email: `week14-user-${i}@example.test`,
    username: `week14_user_${i}`, name: `Seed User ${i}`, password,
  }));
  const posts = Array.from({ length: 10000 }, (_, i) => ({
    id: postId(i), authorId: userId(i % 100),
    content: `Synthetic network engineering post ${i}`, createdAt: createdAt(i),
  }));
  const follows = Array.from({ length: 100 }, (_, i) => ({
    id: `${prefix}-follow-${i}`, followerId: userId(i), followingId: userId((i + 1) % 100),
  }));
  const comments = Array.from({ length: 5000 }, (_, i) => ({
    id: `${prefix}-comment-${i}`, postId: postId(i % 100), authorId: userId((i + 1) % 100),
    content: `Synthetic comment ${i}`, createdAt: createdAt(i),
  }));
  const likes = Array.from({ length: 10000 }, (_, i) => ({
    id: `${prefix}-like-${i}`, postId: postId(i), userId: userId((i + 1) % 100),
  }));
  const chats = Array.from({ length: 50 }, (_, i) => ({ id: chatId(i) }));
  const participants = chats.flatMap((chat, i) => [
    { id: `${prefix}-participant-${i}-a`, chatId: chat.id, userId: userId(i) },
    { id: `${prefix}-participant-${i}-b`, chatId: chat.id, userId: userId(i + 50) },
  ]);
  const messages = Array.from({ length: 10000 }, (_, i) => {
    const chat = i % 50;
    return {
      id: `${prefix}-message-${i}`, chatId: chatId(chat),
      senderId: userId(chat + (Math.floor(i / 50) % 2) * 50),
      content: `Synthetic message ${i}`, createdAt: createdAt(i), sent: true,
    };
  });

  await prisma.$transaction(async (tx) => {
    await tx.user.createMany({ data: users, skipDuplicates: true });
    await tx.post.createMany({ data: posts, skipDuplicates: true });
    await tx.follow.createMany({ data: follows, skipDuplicates: true });
    await tx.comment.createMany({ data: comments, skipDuplicates: true });
    await tx.like.createMany({ data: likes, skipDuplicates: true });
    await tx.chat.createMany({ data: chats, skipDuplicates: true });
    await tx.chatParticipant.createMany({ data: participants, skipDuplicates: true });
    await tx.message.createMany({ data: messages, skipDuplicates: true });
  }, { timeout: 120000 });

  console.log('Seed complete. Example login: week14-user-0@example.test / NetlinkSeed123!');
  console.log(`Benchmark IDs: author=${userId(0)}, post=${postId(0)}, chat=${chatId(0)}`);
}

main().catch((error) => {
  console.error('Seed failed:', error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
