import assert from 'node:assert/strict';
import {
  isPaymentOwnedByTeam,
  isScrimChallengerUser,
  isScrimHostUser,
} from './src/lib/serverAuthorization.ts';

const scrim = {
  hostUserId: 'host-uid',
  challengerUserId: 'challenger-uid',
};

assert.equal(isScrimHostUser(scrim, { id: 'host-uid', role: 'TEAM' }), true);
assert.equal(isScrimHostUser(scrim, { id: 'other-uid', role: 'TEAM' }), false);
assert.equal(isScrimChallengerUser(scrim, { id: 'challenger-uid', role: 'TEAM' }), true);
assert.equal(isScrimChallengerUser(scrim, { id: 'host-uid', role: 'TEAM' }), false);
assert.equal(isScrimHostUser(scrim, { id: 'host-uid', role: 'CASTER' }), false);

assert.equal(
  isPaymentOwnedByTeam({ scrimSide: 'host' }, scrim, { id: 'host-uid', role: 'TEAM' }),
  true
);
assert.equal(
  isPaymentOwnedByTeam(
    { ownerUid: 'different-uid', scrimSide: 'host' },
    scrim,
    { id: 'host-uid', role: 'TEAM' }
  ),
  false
);
assert.equal(
  isPaymentOwnedByTeam({ scrimSide: 'challenger' }, scrim, { id: 'host-uid', role: 'TEAM' }),
  false
);
assert.equal(
  isPaymentOwnedByTeam({ scrimSide: 'host' }, { hostUserId: undefined }, { id: 'host-uid', role: 'TEAM' }),
  false
);

console.log('Server authorization identity checks passed.');
