import test from 'node:test';
import assert from 'node:assert/strict';
import {
    linkOptions,
    residentLabel,
    sharedAccountAdvice,
    unmatchedNotice,
    type UnmatchedAccount
} from './unmatchedAccounts.ts';

const account = (residents: UnmatchedAccount['residents']) => ({
    id: '900',
    courses: ['Algebra'],
    residents,
    not_resident: false
});

void test('a shared account links only to its residents at this facility', () => {
    const shared = account([
        { id: 102, facility_id: 1 },
        { id: 103, facility_id: 2 }
    ]);
    assert.deepEqual(linkOptions(shared, 1, []), [
        { id: 102, label: 'Resident 102' }
    ]);
    assert.deepEqual(linkOptions(shared, 3, []), []);
});

void test('an unlinked account links to residents with no account', () => {
    assert.deepEqual(
        linkOptions(account([]), 1, [
            { id: 101, name: 'Ada Lane', username: 'alane' }
        ]),
        [{ id: 101, label: 'Ada Lane (alane)' }]
    );
});

void test('residents at other facilities are unnamed unless named', () => {
    assert.equal(residentLabel({ id: 102, facility_id: 1 }, 1), 'Resident 102');
    assert.equal(
        residentLabel({ id: 103, facility_id: 2 }, 1),
        'a resident at another facility'
    );
    assert.equal(
        residentLabel({ id: 103, name: 'Bo Reyes', facility_id: 2 }, 1),
        'Bo Reyes'
    );
});

void test('a shared account with no resident here says where it is linked', () => {
    assert.equal(sharedAccountAdvice(true), 'Choose the one it belongs to.');
    assert.match(sharedAccountAdvice(false), /linked from one of theirs/);
});

void test('the notice only says to link where accounts are linked here', () => {
    assert.match(unmatchedNotice(false, true), /^Link resident accounts/);
    assert.doesNotMatch(unmatchedNotice(false, false), /Link/);
    assert.match(unmatchedNotice(false, false), /sign in to the platform once/);
    assert.match(unmatchedNotice(true, false), /hold back withdrawing/);
});
