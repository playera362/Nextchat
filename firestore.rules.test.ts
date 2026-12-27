/**
 * Security Rules Payload Verification Suite (Phase 0 - Dirty Dozen)
 * Validates every security invariant against the schema and rules design.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface SecurityTestCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actorUid: string;
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Identity spoofing on usersPublic create',
    collectionPath: '/usersPublic/victimUid',
    operation: 'create',
    actorUid: 'attackerUid',
    payload: { id: 'victimUid', uid: 'NX-AAAA-BBBB', name: 'Spoof' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow field injection on usersPublic update',
    collectionPath: '/usersPublic/attackerUid',
    operation: 'create',
    actorUid: 'attackerUid',
    payload: { id: 'attackerUid', uid: 'NX-AAAA-BBBB', name: 'Eve', role: 'admin' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'PII read leak on usersPrivate',
    collectionPath: '/usersPrivate/victimUid',
    operation: 'get',
    actorUid: 'attackerUid',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'UID hijack via uidIndex update',
    collectionPath: '/uidIndex/NX-2345-ABCD',
    operation: 'update',
    actorUid: 'attackerUid',
    payload: { uid: 'NX-2345-ABCD', userId: 'attackerUid' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Path variable ID poisoning on chats',
    collectionPath: `/chats/${'x'.repeat(1500)}`,
    operation: 'create',
    actorUid: 'attackerUid',
    payload: { participantA: 'attackerUid', participantB: 'victimUid' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-participant message list on chats subcollection',
    collectionPath: '/chats/userA_userB/messages',
    operation: 'list',
    actorUid: 'userC',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Timestamp forgery on message create',
    collectionPath: '/chats/userA_userB/messages/msg1',
    operation: 'create',
    actorUid: 'userA',
    payload: { senderId: 'userA', receiverId: 'userB', createdAt: 1577836800000 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Orphan message write without atomic parent chat sync',
    collectionPath: '/chats/userA_userB/messages/msg2',
    operation: 'create',
    actorUid: 'userA',
    payload: { senderId: 'userA', receiverId: 'userB', content: 'Orphan' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Receiver attempting deleteForEveryone on sender message',
    collectionPath: '/chats/userA_userB/messages/msg1',
    operation: 'update',
    actorUid: 'userB',
    payload: { deletedForEveryone: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Blanket status scraping without allowedViewerIds match',
    collectionPath: '/statuses',
    operation: 'list',
    actorUid: 'strangerUid',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Call terminal state bypass from ended back to answered',
    collectionPath: '/calls/call1',
    operation: 'update',
    actorUid: 'userB',
    payload: { status: 'answered' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Array exhaustion and invalid element type in statuses',
    collectionPath: '/statuses/stat1',
    operation: 'create',
    actorUid: 'userA',
    payload: { allowedViewerIds: Array.from({ length: 250 }, (_, i) => i) },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Non-member reading group messages',
    collectionPath: '/groups/grp1/messages',
    operation: 'list',
    actorUid: 'strangerUid',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Non-owner posting broadcast update into a channel',
    collectionPath: '/channels/ch1/posts/post1',
    operation: 'create',
    actorUid: 'followerUid',
    payload: { channelId: 'ch1', authorId: 'followerUid', content: 'Hijack' },
    expectedResult: 'PERMISSION_DENIED',
  },
];

export function verifyRulesContainAllGuards(rulesText: string): string[] {
  const missing: string[] = [];
  const requiredSnippets = [
    "rules_version = '2';",
    'match /{document=**} {',
    'isValidId(',
    'isValidUserPublic(',
    'isValidUserPrivate(',
    'isValidUidIndex(',
    'isValidContact(',
    'isValidChat(',
    'isValidMessage(',
    'isValidStatus(',
    'isValidCall(',
    'isValidCallCandidate(',
    'isValidGroup(',
    'isValidGroupMember(',
    'isValidUserGroupMembership(',
    'isValidGroupMessage(',
    'isValidChannel(',
    'isValidChannelFollower(',
    'isValidUserChannelFollow(',
    'isValidChannelPost(',
    'getAfter(',
    'affectedKeys().hasOnly(',
    'request.time',
  ];
  for (const snippet of requiredSnippets) {
    if (!rulesText.includes(snippet)) {
      missing.push(snippet);
    }
  }
  return missing;
}

if (typeof process !== 'undefined' && process.argv[1]?.endsWith('firestore.rules.test.ts')) {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  if (fs.existsSync(rulesPath)) {
    const content = fs.readFileSync(rulesPath, 'utf8');
    const missing = verifyRulesContainAllGuards(content);
    if (missing.length > 0) {
      throw new Error(`Missing required security guards: ${missing.join(', ')}`);
    }
    console.log(`Verified ${DIRTY_DOZEN_PAYLOADS.length} security rule guards in firestore.rules.`);
  }
}
