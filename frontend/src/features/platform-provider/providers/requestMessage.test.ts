import test from 'node:test';
import assert from 'node:assert/strict';
import { enrollFailureTitle, requestMessage } from './requestMessage.ts';

void test('no answer says the change may have been saved', () => {
    assert.match(
        requestMessage({ status: 0 }, 'x'),
        /may still have been saved/
    );
    assert.equal(requestMessage({ status: 409, message: 'Busy' }, 'x'), 'Busy');
    assert.equal(requestMessage({ status: 500 }, 'Fallback'), 'Fallback');
});

void test('an unanswered enroll is not called a failure', () => {
    assert.equal(
        enrollFailureTitle(0, 'Ada', 'Algebra'),
        "Ada's enrollment in Algebra wasn't confirmed."
    );
    assert.equal(
        enrollFailureTitle(409, 'Ada', 'Algebra'),
        'Ada was not enrolled in Algebra.'
    );
});
