import test from 'node:test';
import assert from 'node:assert/strict';
import {
    facilitiesKey,
    platformCheckKey,
    residentsStaleAfter,
    signInKey,
    staleAfterPlatformSave,
    startingFacility
} from './keys.ts';

void test('a Central Office admin starts with no facility chosen', () => {
    assert.equal(startingFacility(undefined, undefined), 0);
    assert.equal(startingFacility(undefined, 4), 4);
    assert.equal(startingFacility(7, undefined), 7);
    assert.equal(startingFacility(7, 4), 7);
});

void test('a new address that cleared sign-in reloads the sign-in cards', () => {
    assert.deepEqual(staleAfterPlatformSave(3, false), [platformCheckKey(3)]);
    assert.deepEqual(staleAfterPlatformSave(3, true), [
        platformCheckKey(3),
        signInKey(3)
    ]);
    assert.equal(signInKey(3), '/api/platform-provider/providers/3/saml');
});

void test('linking an account reloads the residents, marks do not', () => {
    assert.equal(residentsStaleAfter('link'), true);
    assert.equal(residentsStaleAfter('mark'), false);
    assert.equal(residentsStaleAfter('unmark'), false);
});

void test('the facility pickers ask for every facility', () => {
    assert.equal(facilitiesKey(false), null);
    const key = facilitiesKey(true);
    assert.ok(key);
    const perPage = Number(
        new URL(key, 'http://x').searchParams.get('per_page')
    );
    assert.ok(perPage > 20, `per_page ${perPage} is core's default page`);
});
