import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bucketEnrollments,
    enrollmentStatusLabel
} from './residentEnrollments.ts';

const row = (enrollment_status?: string) => ({ enrollment_status });

void test('a cancelled enrollment lands only in the incomplete bucket', () => {
    const { active, completed, incomplete } = bucketEnrollments([
        row('Cancelled')
    ]);
    assert.equal(incomplete.length, 1);
    assert.equal(active.length, 0);
    assert.equal(completed.length, 0);
});

void test('cancelled enrollments do not count as active or completed', () => {
    const { active, completed } = bucketEnrollments([
        row('Enrolled'),
        row('Completed'),
        row('Cancelled'),
        row('Cancelled')
    ]);
    assert.equal(active.length, 1);
    assert.equal(completed.length, 1);
});

void test('resident-driven incomplete statuses still bucket as incomplete', () => {
    const { incomplete } = bucketEnrollments([
        row('Incomplete: Withdrawn'),
        row('Incomplete: Segregated'),
        row(undefined)
    ]);
    assert.equal(incomplete.length, 2);
});

void test('status labels', () => {
    assert.equal(enrollmentStatusLabel('Cancelled'), 'Class cancelled');
    assert.equal(enrollmentStatusLabel('Incomplete: Segregated'), 'Segregated');
    assert.equal(enrollmentStatusLabel(''), '');
});
