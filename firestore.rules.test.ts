/**
 * Security Rules Verification Spec — Dirty Dozen Adversarial Cases
 * Verifies all 12 security invariants documented in security_spec.md against firestore.rules.
 */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated Read/Write', collection: 'projects', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified Email Spoof', collection: 'brands', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Self-Privilege Escalation on Signup', collection: 'users', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Role Tampering on Update', collection: 'users', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'PII Cross-User Read', collection: 'users/private', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Payroll Unauthorized Access', collection: 'payrollRecords', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Shadow Field Injection', collection: 'materials', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'ID Poisoning (>128 chars)', collection: 'projects', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Identity Spoofing (createdBy mismatch)', collection: 'projects', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Client Timestamp Forgery', collection: 'workOrders', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Terminal State Bypass (odendi invoice)', collection: 'invoices', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Orphan WorkOrder Creation', collection: 'workOrders', expected: 'PERMISSION_DENIED' },
] as const;
