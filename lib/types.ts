import type { PromotionSummary } from './campaigns';

export type RoomStatus = 'vacant' | 'occupied' | 'reserved' | 'maintenance';
export type InvoiceStatus = 'unpaid' | 'paid' | 'overdue';
export type InquiryStatus = 'new' | 'contacted' | 'accepted' | 'rejected' | 'cancelled';
export type UserRole = 'host' | 'tenant' | 'viewer' | 'admin';
export type RepairStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export type User = {
  id: string;
  username: string;
  password?: string;
  disabled?: boolean;
  role: UserRole;
  fullName: string;
  phone: string;
  email?: string | null;
  emailVerifiedAt?: string | null;
  emailVerificationSent?: boolean;
  tenantId?: string; // Liên kết với bảng Tenant nếu là Người thuê
  favorites?: string[]; // Danh sách ID phòng yêu thích
};

export type Property = {
  id: string;
  name: string;
  address: string;
  description?: string;
  amenities?: string[];
  registeredRoomCount?: number;
};

export type RoomType = 'premium' | 'standard';

export type Room = {
  listingId?: string;
  id: string;
  propertyId: string;
  type: RoomType;
  code: string;
  floor: number;
  area: number;
  price: number;
  deposit: number;
  electricityRate: number;
  waterRate: number;
  status: RoomStatus;
  amenities: string[];
  description: string;
  listed: boolean;
  maxOccupants: number;
  currentOccupantsCount: number;
  images: string[]; // Danh sách ảnh chi tiết của phòng để người thuê xem
};

export type Tenant = {
  id: string;
  fullName: string;
  phone: string;
  idNumber: string;
  note: string;
  stay?: {
    roomId: string;
    roomCode: string;
    propertyName: string;
    startedAt: string;
    endedAt: string | null;
    roommates: string[];
  } | null;
};

export type ContractActivation = {
  code: string;
  message: string;
  startDate: string | null;
  canInvoice: boolean;
};

export type Contract = {
  activation?: ContractActivation;
  promotion?: PromotionSummary | null;
  id: string;
  roomId: string;
  tenantId: string;
  startDate: string;
  endDate?: string; // Ngày kết thúc hợp đồng
  monthlyRent: number;
  deposit: number;
  active: boolean;
};

export type ContractDetail = Omit<Contract, 'endDate' | 'monthlyRent' | 'deposit'> & {
  endDate: string | null;
  monthlyRent: string | number;
  deposit: string | number;
  acknowledgedAt: string | null;
  termsAvailable?: boolean;
  versioned?: boolean;
  currentVersion?: { number: number; receivedAt: string | null };
  room: { code: string; property: { id: string; name: string; address: string } };
  tenant: { fullName: string };
};

export type RepairRequest = {
  id: string;
  roomId: string;
  tenantId: string;
  description: string;
  images?: string[];
  status: RepairStatus;
  createdAt: string;
  updatedAt: string;
};

export type Invoice = {
  total?: number | string;
  promotion?: { originalRent: string; discountAmount: string; application: { title: string } } | null;
  electricityRate?: number;
  waterRate?: number;
  id: string;
  roomId: string;
  tenantId: string;
  period: string;
  dueDate?: string;
  rent: number;
  electricityOld: number;
  electricityNew: number;
  waterOld: number;
  waterNew: number;
  other: number;
  otherNote: string;
  status: InvoiceStatus;
  createdAt: string;
  paidAt?: string;
};

export type Inquiry = {
  promotion?: PromotionSummary | null;
  user?: { tenantId: string | null } | null;
  listing?: { title: string } | null;
  room?: { code: string };
  userId?: string;
  id: string;
  roomId: string;
  name: string;
  phone: string;
  message: string;
  createdAt: string;
  status: InquiryStatus;
};

export type Viewing = {
  listing?: { title: string } | null;
  room?: { code: string };
  id: string; roomId: string; userId: string; name: string; phone: string;
  scheduledAt: string; status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
};
export type AppData = {
  viewings?: Viewing[];
  properties: Property[];
  rooms: Room[];
  tenants: Tenant[];
  contracts: Contract[];
  invoices: Invoice[];
  inquiries: Inquiry[];
  repairRequests: RepairRequest[];
  isPremiumUser: boolean;
};
