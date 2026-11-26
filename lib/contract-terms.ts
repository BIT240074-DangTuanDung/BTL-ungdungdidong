export const editableClauseLabels = {
  useRules: 'Nội quy sử dụng phòng',
  assetCare: 'Bảo quản tài sản',
  repairs: 'Báo hỏng và sửa chữa',
  handover: 'Quy trình bàn giao',
};
export const clauseLabels = {
  ...editableClauseLabels,
  payment: 'Kỳ và phương thức thanh toán',
  utilities: 'Điện, nước và phí dịch vụ',
  renewal: 'Gia hạn',
  termination: 'Chấm dứt hợp đồng',
  deposit: 'Thỏa thuận về cọc',
  dispute: 'Giải quyết tranh chấp',
};

export type EditableClauses = Record<keyof typeof editableClauseLabels, string>;
export type TermsDraft = Record<keyof typeof clauseLabels, string> & {
  landlordAddress: string; tenantAddress: string; documentRef: string;
};
export const emptyTerms: TermsDraft = {
  landlordAddress: '', tenantAddress: '', documentRef: '', useRules: '', assetCare: '', repairs: '',
  handover: '', payment: '', utilities: '', renewal: '', termination: '', deposit: '', dispute: '',
};
export const dateOnly = (value: string) => value.slice(0, 10);
export const validDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && dateOnly(new Date(value).toISOString()) === value;
export const validTerms = (draft: TermsDraft) =>
  [draft.landlordAddress, draft.tenantAddress, draft.documentRef].every(value => value.trim().length >= 3);

export type ContractVersion = {
  id: string; number: number; contentHash: string; publishedAt: string;
  receipts: { receivedAt: string }[];
  content: {
    landlord: { name: string; address: string }; tenant: { name: string; address: string };
    room: { code: string; property: string; address: string };
    startDate: string; endDate: string | null; billing: { rent: string; deposit: string; electricity: string; water: string };
    clauses: Record<keyof typeof clauseLabels, string>; documentRef: string;
  };
};

export type ContractParty = 'HOST' | 'TENANT';
export type ContractChangeKind = 'TERMS' | 'RENEWAL' | 'TERMINATION';
export type ContractChange = {
  id: string; baseVersionId: string; proposedBy: ContractParty; proposedById: string; kind: ContractChangeKind;
  status: 'PENDING' | 'ACCEPTED' | 'APPLIED' | 'REJECTED' | 'WITHDRAWN' | 'CANCELLED';
  proposal: { reason: string; endOn?: string; clauses?: EditableClauses };
  documentRef: string | null; decisionNote: string | null; revision: number; createdAt: string;
};
export type HandoverKind = 'CHECK_IN' | 'CHECK_OUT';
export type HandoverItem = { name: string; quantity: number; condition: string };
export type Handover = {
  id: string; number: number; versionId: string; kind: HandoverKind; actualOn: string; createdAt: string;
  condition: string; keys: string; electricity: string; water: string; items: HandoverItem[];
  confirmations: { party: ContractParty; decision: 'CONFIRMED' | 'DISPUTED'; note: string }[];
};
export type ContractTermsData = {
  writable: boolean; today: string; endOn: string | null;
  lifecycle: 'ENDED' | 'AWAITING_HANDOVER' | 'SCHEDULED' | 'ACTIVE';
  versions: ContractVersion[]; changes: ContractChange[]; handovers: Handover[];
};
export type ContractBalanceRow = {
  id: string; period: string; dueDate: string; amount: string; received: string; outstanding: string; historicalPaid: boolean;
  payments: { id: string; amount: string; status: 'pending' | 'confirmed'; confirmedAt: string | null }[];
};
