export type QrPassPresentation =
  | { kind: 'qr'; qrToken: string }
  | { kind: 'manual'; manualCode: string };

export interface QrPassDeclaredScope {
  buildingId: string;
  unitId: string;
}

export type QrPassRejectionReason =
  | 'malformed'
  | 'tampered'
  | 'not_found'
  | 'no_active_shift'
  | 'building_mismatch'
  | 'unit_mismatch'
  | 'expired'
  | 'not_yet_valid'
  | 'used'
  | 'revoked';

export interface QrPassRejection {
  kind: 'rejected';
  requestId: string;
  reason: QrPassRejectionReason;
  usedAt?: Date;
  validatedByStaffId?: string;
}

export interface QrPassValid {
  kind: 'valid';
  requestId: string;
  passId: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  visitId: string;
  actorPersonId: string;
}

export type QrPassValidationResult = QrPassValid | QrPassRejection;

export type QrPassConsumed = Omit<QrPassValid, 'kind'> & {
  kind: 'consumed';
  usedAt: Date;
  validatedByStaffId: string;
};

export type QrPassConsumeResult = QrPassConsumed | QrPassRejection;
