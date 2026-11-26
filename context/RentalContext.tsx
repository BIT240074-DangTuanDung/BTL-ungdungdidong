import { actionAlert, clearActionFeedback } from '@/lib/action-feedback';
import { backendUrl, list, roomNumbers, invoiceNumbers, clearSession, loginRemote, logoutRemote, loadPublic, loadRemote, loadSavedUser, request, requestWithReplayKey, BackendError } from '@/lib/backend';
import type { TermsDraft } from '@/lib/contract-terms';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { initDatabase, loadAppData, saveAppData } from '@/lib/database';
import { validateInvoice } from '@/lib/business';
import { createId } from '@/lib/ids';
import { seedData } from '@/lib/seed';
import type {
  AppData,
  Contract,
  Inquiry,
  Invoice,
  InvoiceStatus,
  RepairRequest,
  RepairStatus,
  Room,
  RoomStatus,
  Tenant,
  User,
  UserRole,
} from '@/lib/types';

const STORAGE_KEY = '@hethongquanlytro/v1';
const USERS_KEY = '@hethongquanlytro/users';

// Đọc danh sách tài khoản đã đăng ký trên thiết bị
async function loadUsers(): Promise<User[]> {
  try {
    const raw = await AsyncStorage.getItem(USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as User[]) : [];
  } catch (error) {
    console.warn('Không đọc được danh sách tài khoản', error);
    return [];
  }
}

// Ghi danh sách tài khoản xuống thiết bị để lần sau đăng nhập lại vẫn còn
async function persistUsers(users: User[]): Promise<void> {
  await AsyncStorage.setItem(USERS_KEY, JSON.stringify(users));
}

// Dữ liệu cũ (đã lưu trên máy) vẫn mang tên/địa chỉ "Nhà trọ Bình Thạnh".
// Cập nhật một lần sang "Phòng trọ CMC" tại Hà Nội khi tải lên.
const LEGACY_PROPERTY_NAME = 'Nhà trọ Bình Thạnh';
const PROPERTY_UPDATE = {
  name: seedData.properties[0]?.name ?? 'Phòng trọ CMC',
  address: seedData.properties[0]?.address ?? '',
};

function applyMigrations(data: AppData): AppData {
  const canonicalById = new Map(seedData.rooms.map((room) => [room.id, room]));

  // Bổ sung loại phòng mặc định và loại bỏ URL ảnh cũ không còn sử dụng.
  const uniqueRooms = [...new Map(data.rooms.filter((room) => room?.id).map((room) => [String(room.id), room])).values()];
  const rooms = uniqueRooms.map((room) => {
    const canonical = canonicalById.get(room.id);
    const images = (room.images ?? []).filter((uri) =>
      !uri.startsWith('https://coresg-normal.trae.ai/api/ide/v1/text_to_image?')
    );
    if (!canonical) {
      return { ...room, type: room.type ?? 'standard', images };
    }
    return {
      ...room,
      type: room.type ?? canonical.type,
      code: room.code,
      floor: room.floor,
      images,
    };
  });

  return {
    ...data,
    invoices: data.invoices.map(i => ({...i, electricityRate:i.electricityRate ?? data.rooms.find(r=>r.id===i.roomId)?.electricityRate ?? 0, waterRate:i.waterRate ?? data.rooms.find(r=>r.id===i.roomId)?.waterRate ?? 0})),
    rooms,
    properties: data.properties.map((item) =>
      item.name === LEGACY_PROPERTY_NAME ? { ...item, ...PROPERTY_UPDATE } : item
    ),
  };
}

type RepairInput = Pick<RepairRequest, 'roomId' | 'description' | 'images'> & { tenantId?: string };

type RentalContextValue = AppData & {
  adminUsers: User[];
  refreshUsers: () => Promise<void>;
  blockUser: (id: string, disabled: boolean) => Promise<void>;
  moderateRoom: (id: string, listed: boolean) => Promise<void>;
  bookViewing: (roomId: string, scheduledAt: string) => Promise<void>;
  updateViewing: (id: string, status: 'confirmed' | 'completed' | 'cancelled') => Promise<void>;
  saveProperty: (input: Pick<AppData['properties'][number], 'name' | 'address' | 'description' | 'amenities'>, id?: string, replayKey?: string) => Promise<void>;
  refresh: () => Promise<void>;
  ready: boolean;
  sessionError: string;
  retrySession: () => void;
  dataError: string;
  dataLoading: boolean;
  currentUser: User | null;
  userRole: UserRole;
  currentTenantId?: string;
  login: (username: string, password: string, rememberSession?: boolean) => Promise<User | null>;
  register: (input: Omit<User, 'id'> & { invitation?: { propertyId: string; code: string } }) => Promise<User | null>;
  logout: () => Promise<void>;
  updateProfile: (input: { fullName?: string; phone?: string; email?: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  setUserRole: (role: UserRole, tenantId?: string) => void;
  toggleFavorite: (roomId: string) => Promise<void>;
  property: AppData['properties'][number] | undefined;
  addRoom: (input: Omit<Room, 'id' | 'propertyId'> & {propertyId?:string}) => string | Promise<string>;
  updateRoom: (id: string, patch: Partial<Room>) => Promise<void>;
  uploadRoomImage: (id:string, base64:string) => Promise<void>;
  deleteRoom: (id: string) => void | Promise<void>;
  addTenant: (input: Omit<Tenant, 'id'>) => string | Promise<string>;
  updateTenant: (id: string, patch: Partial<Tenant>) => void;
  rentOut: (roomId: string, tenantId: string, startDate: string) => Promise<void>;
  createContract: (input: {
    inquiryId?: string;
    terms?: TermsDraft;
    roomId: string;
    tenantId: string;
    startDate: string;
    endDate?: string;
    monthlyRent: number | string;
    deposit: number;
  }) => Promise<void>;
  vacateRoom: (roomId: string) => Promise<void>;
  setRoomStatus: (roomId: string, status: RoomStatus, listed?: boolean) => Promise<void>;
  addInvoice: (input: Omit<Invoice, 'id' | 'createdAt' | 'paidAt'>, retrySafe?: boolean, contractId?: string, roomRentalId?: string) => Promise<void>;
  setInvoiceStatus: (id: string, status: InvoiceStatus, payment?: { method: 'cash'; idempotencyKey: string; note?: string }) => Promise<void>;
  addInquiry: (input: Omit<Inquiry, 'id' | 'createdAt' | 'status'>) => Promise<void>;
  markInquiryContacted: (id: string) => Promise<void>;
  addRepairRequest: (input: RepairInput) => Promise<void>;
  updateRepairStatus: (id: string, status: RepairStatus) => Promise<void>;
  resolveInquiry: (id: string, status: 'accepted' | 'rejected' | 'cancelled') => Promise<void>;
  resetDemo: () => void;
  activeContractForRoom: (roomId: string) => Contract | undefined;
  tenantById: (id: string) => Tenant | undefined;
  roomById: (id: string) => Room | undefined;
};

const RentalContext = createContext<RentalContextValue | null>(null);

const emptyData: AppData = {
  properties: [], rooms: [], tenants: [], contracts: [], invoices: [], inquiries: [],
  repairRequests: [], viewings: [], isPremiumUser: false,
};
const partialDataMessage = 'Chưa tải đủ dữ liệu. Phiên đăng nhập vẫn còn hiệu lực.';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.';

export function RentalProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(backendUrl ? emptyData : seedData);
  const [adminUsers, setAdminUsers] = useState<User[]>([]);
  const [ready, setReady] = useState(!backendUrl);
  const [sessionError, setSessionError] = useState('');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [dataError, setDataError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const dataLoadId = useRef(0);
  const [db, setDb] = useState<any>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const activeUserId = useRef<string | undefined>(undefined);
  const favoriteWrites = useRef(new Set<string>());
  const [userRole, setUserRoleState] = useState<UserRole>('viewer'); // Mặc định là Người xem
  const [currentTenantId, setCurrentTenantId] = useState<string | undefined>(undefined);

  const setAccount = useCallback((user: User | null) => {
    if (activeUserId.current !== user?.id) clearActionFeedback();
    activeUserId.current = user?.id;
    setCurrentUser(user);
    setUserRoleState(user?.role ?? 'viewer');
    setCurrentTenantId(user?.tenantId);
  }, []);

  const clearAccount = useCallback(() => {
    dataLoadId.current += 1;
    setAccount(null);
    setAdminUsers([]);
    setDataError('');
    setDataLoading(false);
    if (backendUrl) setData(emptyData);
  }, [setAccount]);

  const loadAccountData = useCallback(async (user: User) => {
    const loadId = ++dataLoadId.current;
    setDataLoading(true);
    let partial = false;
    try {
      const loaded = await loadRemote(user, () => { partial = true; });
      if (activeUserId.current !== user.id || dataLoadId.current !== loadId) return;
      setData(loaded.data);
      setAccount(loaded.user);
      setDataError(partial ? partialDataMessage : '');
    } catch (error) {
      if (activeUserId.current === user.id && dataLoadId.current === loadId) setDataError(errorMessage(error));
    } finally {
      if (dataLoadId.current === loadId) setDataLoading(false);
    }
  }, [setAccount]);

  const retrySession = useCallback(() => {
    setReady(false);
    setSessionError('');
    setSessionAttempt(attempt => attempt + 1);
  }, []);

  useEffect(() => {
    if (!backendUrl) return;
    let cancelled = false;
    const bootstrap = async () => {
      try {
        const user = await loadSavedUser();
        if (!cancelled && user) {
          setAccount(user);
          void loadAccountData(user);
        }
      } catch (error) {
        if (!cancelled) setSessionError(errorMessage(error));
      } finally {
        if (!cancelled) setReady(true);
      }
    };
    void bootstrap();
    return () => { cancelled = true; };
  }, [loadAccountData, sessionAttempt, setAccount]);

  const login = useCallback(async (username: string, password: string, rememberSession = false): Promise<User | null> => {
    if (backendUrl) {
      const user = await loginRemote(username.trim().toLowerCase(), password, rememberSession);
      setAccount(user);
      void loadAccountData(user);
      return user;
    }
    const name = username.trim().toLowerCase();

    // Demo mode accepts only accounts explicitly registered on this device.
    const users = await loadUsers();
    const matches = users.filter((item) => item.username.toLowerCase() === name || item.email?.toLowerCase() === name || item.phone.trim() === username.trim());
    const registered = matches.length === 1 && matches[0].password === password && !matches[0].disabled ? matches[0] : undefined;
    if (registered) {
      setCurrentUser({...registered, password: undefined});
      setUserRoleState(registered.role);
      setCurrentTenantId(registered.tenantId);
      return registered;
    }

    return null;
  }, [loadAccountData, setAccount]);

  const register = useCallback(
    async (input: Omit<User, 'id'> & { invitation?: { propertyId: string; code: string }; propertyAddress?: string; propertyRoomCount?: number }): Promise<User | null> => {
      if (backendUrl) {
        return request<User>('/auth/register','POST',{role:input.role,username:input.username,password:input.password,fullName:input.fullName,phone:input.phone,email:input.email,...(input.invitation ? { invitation: input.invitation } : {}),...(input.role === 'host' ? { propertyAddress: input.propertyAddress, propertyRoomCount: input.propertyRoomCount } : {})});
      }
      const username = input.username.trim().toLowerCase();
      const users = await loadUsers();

      // Không cho trùng tên đăng nhập (kể cả tài khoản admin mặc định)
      if (input.role === 'admin' || username === 'sysadmin' || username === 'admin' || users.some((item) => item.username === username)) {
        return null;
      }

      const newUser: User = {
        ...input,
        username,
        id: `user_${Date.now()}`,
      };

      if (newUser.role === 'tenant') {
        newUser.tenantId = `tenant_${newUser.id}`;
        setData(prev => ({...prev, tenants: [...prev.tenants, {id:newUser.tenantId!,fullName:newUser.fullName,phone:newUser.phone,idNumber:'',note:''}]}));
      }
      try {
        await AsyncStorage.setItem(USERS_KEY, JSON.stringify([...users, newUser]));
      } catch {
        throw new Error('Không lưu được tài khoản trên thiết bị. Vui lòng thử lại.');
      }
      return newUser;
    },
    []
  );

  const logout = useCallback(async () => {
    if (backendUrl) {
      const revoke = logoutRemote().catch(() => undefined);
      clearAccount();
      await revoke;
    } else {
      clearAccount();
    }
  }, [clearAccount]);

  const updateProfile = useCallback(async (input: { fullName?: string; phone?: string; email?: string }) => {
    if (!currentUser) throw new Error('Vui lòng đăng nhập lại.');
    const patch = {
      ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
    };
    if (patch.fullName !== undefined && !patch.fullName) throw new Error('Họ tên không được để trống.');
    if (patch.phone !== undefined && patch.phone.length < 5) throw new Error('Số điện thoại phải có ít nhất 5 ký tự.');
    if (patch.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) throw new Error('Email chưa đúng định dạng.');

    if (backendUrl) {
      const user = await request<User>('/auth/me', 'PATCH', patch);
      const updated = { ...currentUser, ...user, favorites: currentUser.favorites };
      setCurrentUser(updated);
      return;
    }

    const users = await loadUsers();
    if (!users.some((item) => item.id === currentUser.id)) throw new Error('Tài khoản demo dựng sẵn không hỗ trợ sửa hồ sơ.');
    try {
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(users.map((item) => item.id === currentUser.id ? { ...item, ...patch, password: item.password } : item)));
    } catch {
      throw new Error('Không lưu được hồ sơ vào thiết bị. Vui lòng thử lại.');
    }
    setCurrentUser({ ...currentUser, ...patch });
    if (currentUser.tenantId) {
      setData((prev) => ({ ...prev, tenants: prev.tenants.map((tenant) => tenant.id === currentUser.tenantId ? { ...tenant, ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}), ...(patch.phone !== undefined ? { phone: patch.phone } : {}) } : tenant) }));
    }
  }, [currentUser]);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    if (!currentUser) throw new Error('Vui lòng đăng nhập lại.');
    if (backendUrl) {
      await request('/auth/change-password', 'POST', { currentPassword, newPassword });
      await clearSession();
      clearAccount();
      return;
    }
    if (newPassword.length < 8) throw new Error('Mật khẩu mới phải có ít nhất 8 ký tự.');
    const users = await loadUsers();
    const account = users.find((item) => item.id === currentUser.id);
    if (!account) throw new Error('Tài khoản demo dựng sẵn không hỗ trợ đổi mật khẩu.');
    if (account.password !== currentPassword) throw new Error('Mật khẩu hiện tại không chính xác.');
    try {
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(users.map((item) => item.id === currentUser.id ? { ...item, password: newPassword } : item)));
    } catch {
      throw new Error('Không lưu được mật khẩu vào thiết bị. Vui lòng thử lại.');
    }
  }, [clearAccount, currentUser]);

  const setUserRole = useCallback((role: UserRole, tenantId?: string) => {
    if (currentUser?.role !== role) return;
    setUserRoleState(role);
    setCurrentTenantId(currentUser.tenantId ?? tenantId);
  }, [currentUser]);

  const toggleFavorite = useCallback(async (roomId: string) => {
    if (!currentUser) return;
    const currentFavorites = currentUser.favorites ?? [];
    const nextFavorites = currentFavorites.includes(roomId)
      ? currentFavorites.filter((id) => id !== roomId)
      : [...currentFavorites, roomId];
    
    const updated: User = { ...currentUser, favorites: nextFavorites };
    const users = await loadUsers();
    await persistUsers(users.map((item) => (item.id === updated.id ? { ...item, ...updated, password: item.password } : item)));
    setCurrentUser(updated);
  }, [currentUser]);

  useEffect(() => {
    if (backendUrl) return;
    let cancelled = false;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as AppData;
          if (Array.isArray(parsed.rooms) && Array.isArray(parsed.tenants)) {
            if (!cancelled) setData(applyMigrations(parsed));
            return;
          }
        }
        // 2. Fallback to SQLite
        const _db = await initDatabase();
        if (!cancelled) setDb(_db);

        const loaded = await loadAppData(_db);
        if (loaded && !cancelled) {
          setData(applyMigrations(loaded));
        } else if (!cancelled) {
          // 3. Fallback to AsyncStorage
          const raw = await AsyncStorage.getItem(STORAGE_KEY);
          if (raw && !cancelled) {
            const parsed = JSON.parse(raw) as AppData;
            if (parsed?.rooms && parsed?.tenants) {
              const updated = applyMigrations(parsed);
              setData(updated);
            }
          } else {
            setData(seedData);
          }
        }
      } catch (e) {
        console.error('Failed to init data', e);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveQueue = useRef(Promise.resolve());
  useEffect(() => {
    if (!ready || backendUrl) return;
    saveQueue.current = saveQueue.current.catch(() => {}).then(async () => {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      if (db) await saveAppData(db, data);
    }).catch(() => actionAlert('Chưa lưu được dữ liệu', 'Vui lòng kiểm tra dung lượng thiết bị và thử lại.'));
  }, [data, ready, db]);

  const roleRef = useRef(userRole);
  useEffect(() => { roleRef.current = userRole; }, [userRole]);
  const mutate = useCallback((updater: (prev: AppData) => AppData) => {
    setData((prev) => updater(prev));
  }, []);

  const addRoom = useCallback(
    (input: Omit<Room, 'id' | 'propertyId'> & {propertyId?:string}) => {
      if (currentUser?.role !== 'host' || userRole !== 'host') throw new Error('Chỉ chủ trọ được tạo phòng.');
      const id = createId('room');
      const propertyId = input.propertyId ?? data.properties[0]?.id ?? 'prop_bt';
      const newRoom: Room = { ...input, id, propertyId };

      mutate((prev) => ({
        ...prev,
        rooms: [...prev.rooms, newRoom],
      }));
      return id;
    },
    [mutate, data.properties, currentUser, userRole]
  );

  const updateRoom = useCallback(
    async (id: string, patch: Partial<Room>) => {
      if (currentUser?.role !== 'host' || userRole !== 'host') return;
      mutate((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => (room.id === id ? { ...room, ...patch } : room)),
      }));

    },
    [mutate, currentUser, userRole]
  );

  const deleteRoom = useCallback(
    (id: string) => {
      if (roleRef.current !== 'host') return ;
      mutate((prev) => ({
        ...prev,
        rooms: prev.rooms.filter((room) => room.id !== id),
      }));
    },
    [mutate]
  );

  const addTenant = useCallback(
    (input: Omit<Tenant, 'id'>) => {
      if (roleRef.current !== 'host') return '';
      const id = createId('tenant');
      const newTenant: Tenant = { ...input, id };
      mutate((prev) => ({
        ...prev,
        tenants: [...prev.tenants, newTenant],
      }));
      return id;
    },
    [mutate]
  );

  const updateTenant = useCallback(
    (id: string, patch: Partial<Tenant>) => {
      if (roleRef.current !== 'host') return ;
      mutate((prev) => ({
        ...prev,
        tenants: prev.tenants.map((tenant) => (tenant.id === id ? { ...tenant, ...patch } : tenant)),
      }));
    },
    [mutate]
  );

  // The legacy deposit field stays at zero while deposit collection is paused.
  const createContract = useCallback(
    async (input: {
      roomId: string;
      tenantId: string;
      startDate: string;
      endDate?: string;
      monthlyRent: number | string;
      deposit: number;
    }) => {
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được lập hợp đồng.');
      const room = data.rooms.find((item) => item.id === input.roomId);
      if (!room || !['vacant', 'reserved'].includes(room.status)) throw new Error('Phòng không còn trống để lập hợp đồng.');
      if (data.contracts.some((contract) => contract.roomId === input.roomId && contract.active)) throw new Error('Phòng đã có hợp đồng đang hiệu lực.');
      const newContract: Contract = {
        id: createId('ct'),
        roomId: input.roomId,
        tenantId: input.tenantId,
        startDate: input.startDate,
        endDate: input.endDate,
        monthlyRent: Number(input.monthlyRent),
        deposit: 0,
        active: true,
      };
      mutate((prev) => ({
        ...prev,
        rooms: prev.rooms.map((item) => item.id === input.roomId ? { ...item, status: 'occupied' as const, listed: false } : item),
        contracts: [...prev.contracts, newContract],
      }));
    },
    [mutate, data.rooms, data.contracts]
  );

  const addRepairRequest = useCallback(
    async (input: RepairInput) => {
      const tenantId = currentUser?.tenantId;
      if (currentUser?.role !== 'tenant' || !tenantId || (input.tenantId && input.tenantId !== tenantId)) throw new Error('Tài khoản thuê không khớp với hợp đồng.');
      if (!data.contracts.some(c => c.active && c.roomId === input.roomId && c.tenantId === tenantId)) throw new Error('Chỉ người đang thuê phòng mới gửi yêu cầu sửa chữa.');
      if (!input.description.trim()) throw new Error('Nhập mô tả sự cố trước khi gửi.');
      const id = createId('rep');
      const now = new Date().toISOString();
      const newRequest: RepairRequest = {
        ...input,
        tenantId,
        id,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };

      mutate((prev) => ({
        ...prev,
        repairRequests: [newRequest, ...prev.repairRequests],
      }));
    },
    [mutate, currentUser, data.contracts]
  );

  const updateRepairStatus = useCallback(
    async (id: string, status: RepairStatus) => {
      const current = data.repairRequests.find((item) => item.id === id);
      if (!current) throw new Error('Không tìm thấy yêu cầu sửa chữa.');
      const host = roleRef.current === 'host';
      const tenantCancelling = currentUser?.role === 'tenant' && status === 'cancelled' && current.tenantId === currentUser.tenantId;
      if (!host && !tenantCancelling) throw new Error('Bạn không có quyền cập nhật yêu cầu sửa chữa.');
      const allowed = (current.status === 'pending' && ((host && ['in_progress', 'cancelled'].includes(status)) || tenantCancelling)) || (host && current.status === 'in_progress' && status === 'completed');
      if (!allowed) throw new Error('Yêu cầu sửa chữa không thể chuyển sang trạng thái này.');
      mutate((prev) => ({
        ...prev,
        repairRequests: prev.repairRequests.map((req) =>
          req.id === id && ((req.status === 'pending' && ['in_progress','cancelled'].includes(status)) || (req.status === 'in_progress' && status === 'completed')) ? { ...req, status, updatedAt: new Date().toISOString() } : req
        ),
      }));
    },
    [mutate, data.repairRequests, currentUser]
  );

  const rentOut = useCallback(
    async (roomId: string, tenantId: string, startDate: string) => {
      const room = data.rooms.find((item) => item.id === roomId);
      if (!room) throw new Error('Không tìm thấy phòng.');
      await createContract({
        roomId,
        tenantId,
        startDate,
        monthlyRent: room.price,
        deposit: 0,
      });
    },
    [data.rooms, createContract]
  );

  const vacateRoom = useCallback(
    async (roomId: string) => {
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được kết thúc hợp đồng.');
      if (!data.contracts.some((contract) => contract.roomId === roomId && contract.active)) throw new Error('Phòng chưa có hợp đồng đang hiệu lực.');
      mutate((prev) => {

        return {
          ...prev,
          rooms: prev.rooms.map((room) =>
            room.id === roomId ? { ...room, status: 'vacant' as const, listed: true } : room
          ),
          contracts: prev.contracts.map((contract) =>
            contract.roomId === roomId && contract.active ? { ...contract, active: false } : contract
          ),
        };
      });
    },
    [mutate, data.contracts]
  );

  const setRoomStatus = useCallback(
    async (roomId: string, status: RoomStatus, listed?: boolean) => {
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được cập nhật trạng thái phòng.');
      if (!['vacant', 'maintenance'].includes(status)) throw new Error('Hãy dùng luồng lập hoặc kết thúc hợp đồng để thay đổi tình trạng thuê.');
      const room = data.rooms.find((item) => item.id === roomId);
      if (!room) throw new Error('Không tìm thấy phòng.');
      if (!['vacant', 'maintenance'].includes(room.status)) throw new Error('Hãy kết thúc hợp đồng hoặc xử lý yêu cầu giữ chỗ trước.');
      const finalListed = listed ?? (status === 'vacant');
      mutate((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.id === roomId
            ? { ...room, status, listed: finalListed }
            : room
        ),
      }));
    },
    [mutate, data.rooms]
  );

  const addInvoice = useCallback(
    async (input: Omit<Invoice, 'id' | 'createdAt' | 'paidAt'>) => {
      const id = createId('inv');
      const createdAt = new Date().toISOString();
      const paidAt = input.status === 'paid' ? new Date().toISOString() : undefined;
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được lập hóa đơn.');
      const error = validateInvoice(input, data.invoices);
      if (error) throw new Error(error);
      const room = data.rooms.find(r => r.id === input.roomId);
      if (!room) throw new Error('Không tìm thấy phòng.');
      const newInvoice: Invoice = { ...input, electricityRate: room?.electricityRate, waterRate: room?.waterRate, id, createdAt, paidAt };

      mutate((prev) => ({
        ...prev,
        invoices: [newInvoice, ...prev.invoices],
      }));
    },
    [mutate, data.rooms, data.invoices]
  );

  const setInvoiceStatus = useCallback(
    async (id: string, status: InvoiceStatus, _payment?: { method: 'cash'; idempotencyKey: string; note?: string }) => {
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được cập nhật hóa đơn.');
      const invoice = data.invoices.find(i => i.id === id);
      if (!invoice) throw new Error('Không tìm thấy hóa đơn.');
      if (invoice.status === 'paid') throw new Error('Hóa đơn đã thu, không thể đổi trạng thái.');
      const paidAt = status === 'paid' ? new Date().toISOString() : undefined;
      mutate((prev) => ({
        ...prev,
        invoices: prev.invoices.map((invoice) =>
          invoice.id === id
            ? {
                ...invoice,
                status,
                paidAt,
              }
            : invoice
        ),
      }));
    },
    [mutate, data.invoices]
  );

  const addInquiry = useCallback(
    async (input: Omit<Inquiry, 'id' | 'createdAt' | 'status'>) => {
      const id = createId('inq');
      const createdAt = new Date().toISOString();
      if (!currentUser || !['tenant', 'viewer'].includes(currentUser.role)) throw new Error('Vui lòng đăng nhập tài khoản người thuê hoặc người xem.');
      if (!data.rooms.some(r=>r.id===input.roomId && r.listed && r.status==='vacant')) throw new Error('Phòng không còn nhận yêu cầu thuê.');
      if (data.inquiries.some(i=>i.roomId===input.roomId && i.userId===currentUser.id && ['new','contacted','accepted'].includes(i.status))) throw new Error('Bạn đã có yêu cầu đang xử lý cho phòng này.');
      const newInquiry: Inquiry = { ...input, userId: currentUser.id, id, createdAt, status: 'new' };

      mutate((prev) => ({
        ...prev,
        inquiries: [newInquiry, ...prev.inquiries],

      }));

    },
    [mutate, currentUser, data.rooms, data.inquiries]
  );

  const markInquiryContacted = useCallback(
    async (id: string) => {
      if (roleRef.current !== 'host') throw new Error('Chỉ chủ trọ được xử lý yêu cầu.');
      if (!data.inquiries.some((item) => item.id === id && item.status === 'new')) throw new Error('Yêu cầu không còn ở trạng thái chờ xử lý.');
      mutate((prev) => ({
        ...prev,
        inquiries: prev.inquiries.map((inquiry) =>
          inquiry.id === id ? { ...inquiry, status: 'contacted' } : inquiry
        ),
      }));
    },
    [mutate, data.inquiries]
  );

  const resolveInquiry = useCallback(async (id: string, status: 'accepted' | 'rejected' | 'cancelled') => {
    const item = data.inquiries.find((inquiry) => inquiry.id === id);
    const canChange = !!item && (['new', 'contacted'].includes(item.status) || (status === 'cancelled' && item.status === 'accepted'));
    if (!canChange || !item) throw new Error('Yêu cầu không còn ở trạng thái có thể xử lý.');
    if (status === 'cancelled' ? item.userId !== currentUser?.id : roleRef.current !== 'host') throw new Error('Bạn không có quyền xử lý yêu cầu này.');
    if (status === 'accepted' && !data.rooms.some((room) => room.id === item.roomId && room.status === 'vacant')) throw new Error('Phòng không còn trống.');
    mutate(prev => {
      const request = prev.inquiries.find(i => i.id === id);
      if (!request || (!['new', 'contacted'].includes(request.status) && !(status === 'cancelled' && request.status === 'accepted'))) return prev;
      if (status === 'cancelled' ? request.userId !== currentUser?.id : roleRef.current !== 'host') return prev;
      if (status === 'accepted' && prev.rooms.find(r => r.id === request.roomId)?.status !== 'vacant') return prev;
      return { ...prev,
        inquiries: prev.inquiries.map(i => i.id === id ? { ...i, status } : status === 'accepted' && i.roomId === request.roomId && ['new','contacted'].includes(i.status) ? { ...i, status: 'rejected' as const } : i),
        rooms: prev.rooms.map(r => {
          if (status === 'accepted' && r.id === request.roomId) return { ...r, status: 'reserved' as const, listed: false };
          if (status === 'cancelled' && request.status === 'accepted' && r.id === request.roomId) return { ...r, status: 'vacant' as const, listed: false };
          return r;
        }),
      };
    });
  }, [mutate, currentUser, data.inquiries, data.rooms]);

  const resetDemo = useCallback(() => {
    if (roleRef.current !== 'host') return;
    setData(seedData);
  }, []);

  const activeContractForRoom = useCallback(
    (roomId: string) => data.contracts.find((contract) => contract.roomId === roomId && contract.active),
    [data.contracts]
  );

  const tenantById = useCallback(
    (id: string) => data.tenants.find((tenant) => tenant.id === id),
    [data.tenants]
  );

  const roomById = useCallback(
    (id: string) => data.rooms.find((room) => room.id === id),
    [data.rooms]
  );

  const uploadRoomImage = useCallback(async (id:string, base64:string) => {
    if (!backendUrl || currentUser?.role !== 'host') throw new Error('Chỉ chủ trọ được thêm ảnh.');
    const room = roomNumbers(await request<Room>('/rooms/'+id+'/images','POST',{base64}));
    mutate(prev=>({...prev,rooms:prev.rooms.map(r=>r.id===id?room:r)}));
  }, [currentUser,mutate]);
  const refreshUsers = useCallback(async () => {
    if (currentUser?.role !== 'admin') return;
    setAdminUsers(backendUrl ? await list<User>('/admin/users') : (await loadUsers()).map(({password, ...u}) => u));
  }, [currentUser]);
  const blockUser = useCallback(async (id: string, disabled: boolean) => {
    if (currentUser?.role !== 'admin' || id === currentUser.id) return;
    if (backendUrl) { await request('/admin/users/'+id, 'PATCH', {disabled}); await refreshUsers(); return; }
    const users = await loadUsers();
    if (users.find(u => u.id === id)?.role === 'admin') throw new Error('Không thể khóa quản trị viên.');
    await AsyncStorage.setItem(USERS_KEY, JSON.stringify(users.map(u => u.id === id ? {...u, disabled} : u)));
    await refreshUsers();
  }, [currentUser, refreshUsers]);
  const moderateRoom = useCallback(async (id: string, listed: boolean) => {
    if (currentUser?.role !== 'admin') return;
    if (backendUrl) { const room = roomNumbers(await request<Room>('/admin/rooms/'+id, 'PATCH', {listed})); mutate(prev => ({...prev, rooms:prev.rooms.map(r=>r.id===id?room:r)})); return; }
    mutate(prev => ({...prev, rooms: prev.rooms.map(r => r.id === id ? {...r, listed: listed && r.status === 'vacant'} : r)}));
  }, [currentUser, mutate]);
  const bookViewing = useCallback(async (roomId: string, scheduledAt: string) => {
    if (!currentUser || !['tenant','viewer'].includes(currentUser.role)) throw new Error('Vui lòng đăng nhập tài khoản người thuê.');
    const time = Date.parse(scheduledAt);
    if (!Number.isFinite(time) || time <= Date.now()) throw new Error('Chọn thời gian trong tương lai.');
    if (!data.rooms.some(r => r.id === roomId && r.listed && r.status === 'vacant')) throw new Error('Phòng không còn nhận lịch xem.');
    if ((data.viewings ?? []).some(v => v.roomId === roomId && v.userId === currentUser.id && ['pending','confirmed'].includes(v.status))) throw new Error('Bạn đã có lịch xem phòng này.');
    mutate(prev => ({...prev, viewings:[...(prev.viewings ?? []), {id:createId('view'), roomId,userId:currentUser.id,name:currentUser.fullName,phone:currentUser.phone,scheduledAt:new Date(time).toISOString(),status:'pending'}]}));
  }, [currentUser, data.rooms, data.viewings, mutate]);
  const updateViewing = useCallback(async (id: string, status: 'confirmed' | 'completed' | 'cancelled') => {
    if (!currentUser) throw new Error('Vui lòng đăng nhập lại.');
    const viewing = data.viewings?.find((item) => item.id === id);
    if (!viewing) throw new Error('Không tìm thấy lịch xem.');
    const host = currentUser.role === 'host';
    if (!host && (viewing.userId !== currentUser.id || status !== 'cancelled')) throw new Error('Bạn không có quyền cập nhật lịch này.');
    if (status === 'confirmed' && (!host || viewing.status !== 'pending')) throw new Error('Chỉ chủ trọ được xác nhận lịch đang chờ.');
    if (status === 'completed' && (!host || viewing.status !== 'confirmed' || Date.parse(viewing.scheduledAt) > Date.now())) throw new Error('Chỉ chủ trọ được hoàn thành lịch đã đến giờ.');
    if (status === 'cancelled' && !['pending', 'confirmed'].includes(viewing.status)) throw new Error('Lịch này không thể hủy.');
    mutate(prev => ({...prev, viewings:(prev.viewings ?? []).map(v => {
      if (v.id !== id || !currentUser) return v;
      const host = currentUser.role === 'host';
      if (!host && (v.userId !== currentUser.id || status !== 'cancelled')) return v;
      if (status === 'confirmed' && v.status !== 'pending') return v;
      if (status === 'completed' && (v.status !== 'confirmed' || Date.parse(v.scheduledAt) > Date.now())) return v;
      if (status === 'cancelled' && !['pending','confirmed'].includes(v.status)) return v;
      return {...v,status};
    })}));
  }, [currentUser, data.viewings, mutate]);
  const saveProperty = useCallback(async (input: Pick<AppData['properties'][number], 'name' | 'address' | 'description' | 'amenities'>, id?: string, replayKey?: string) => {
    if (currentUser?.role !== 'host') throw new Error('Chỉ chủ trọ được quản lý khu trọ.');
    if (!input.name.trim() || !input.address.trim()) throw new Error('Nhập tên và địa chỉ khu trọ.');
    const payload = { ...input, name: input.name.trim(), address: input.address.trim() };
    const saved = backendUrl
      ? replayKey && !id
        ? await requestWithReplayKey<AppData['properties'][number]>('/properties/replay', payload, replayKey)
        : await request<AppData['properties'][number]>('/properties' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', payload)
      : { ...payload, id: id ?? createId('prop') };
    mutate(prev => ({ ...prev, properties: id || prev.properties.some(property => property.id === saved.id)
      ? prev.properties.map(property => property.id === saved.id ? { ...property, ...saved } : property)
      : [...prev.properties, saved] }));
  }, [currentUser, mutate]);
  const currentUserId = currentUser?.id;
  const refresh = useCallback(async () => {
    if (!backendUrl) return;
    const loadId = ++dataLoadId.current;
    const isCurrent = () => activeUserId.current === currentUserId && dataLoadId.current === loadId;
    setDataLoading(true);
    try {
      if (!currentUserId) {
        const publicData = await loadPublic();
        if (isCurrent()) setData(publicData);
        return;
      }
      let account: User;
      try { account = await request<User>('/auth/me'); }
      catch (error) {
        if (isCurrent() && error instanceof BackendError && error.status === 401) {
          await clearSession();
          if (isCurrent()) clearAccount();
        }
        throw error;
      }
      const loaded = await loadRemote(account);
      if (!isCurrent()) return;
      setData(loaded.data);
      setAccount(loaded.user);
      setDataError('');
    } catch (error) {
      if (isCurrent()) setDataError(errorMessage(error));
      throw error;
    } finally {
      if (dataLoadId.current === loadId) setDataLoading(false);
    }
  }, [clearAccount, currentUserId, setAccount]);
  const value = useMemo<RentalContextValue>(
    () => ({
      ...data,
      uploadRoomImage, adminUsers, refreshUsers, blockUser, moderateRoom, bookViewing, updateViewing,
      saveProperty, refresh, ready, sessionError, retrySession, dataError, dataLoading,
      currentUser,
      userRole,
      currentTenantId,
      login,
      register,
      logout,
      updateProfile,
      changePassword,
      setUserRole,
      toggleFavorite,
      property: data.properties[0],
      addRoom,
      updateRoom,
      deleteRoom,
      addTenant,
      updateTenant,
      rentOut,
      createContract,
      vacateRoom,
      setRoomStatus,
      addInvoice,
      setInvoiceStatus,
      addInquiry,
      markInquiryContacted,
      addRepairRequest,
      updateRepairStatus,
      resolveInquiry,
      resetDemo,
      activeContractForRoom,
      tenantById,
      roomById,
    }),
    [
      data, uploadRoomImage, adminUsers, refreshUsers, blockUser, moderateRoom, bookViewing, updateViewing, saveProperty, refresh,
      ready, sessionError, retrySession, dataError, dataLoading,
      currentUser,
      userRole,
      currentTenantId,
      login,
      register,
      logout,
      updateProfile,
      changePassword,
      setUserRole,
      toggleFavorite,
      addRoom,
      updateRoom,
      deleteRoom,
      addTenant,
      updateTenant,
      rentOut,
      createContract,
      vacateRoom,
      setRoomStatus,
      addInvoice,
      setInvoiceStatus,
      addInquiry,
      markInquiryContacted,
      addRepairRequest,
      updateRepairStatus,
      resolveInquiry,
      resetDemo,
      activeContractForRoom,
      tenantById,
      roomById,
    ]
  );

  if (backendUrl) {
    const runChecked = async (path:string, method:string, body?:unknown) => {
      await request(path,method,body);
      try { await refresh(); } catch { actionAlert('Đã lưu trên máy chủ', 'Chưa tải lại được danh sách. Hãy bấm Đồng bộ dữ liệu; không gửi lại thao tác.'); }
    };
    const unsupported = () => { actionAlert('Chưa được hỗ trợ trên máy chủ', 'Chức năng này chưa có API tương ứng. Không có dữ liệu nào được thay đổi.'); };
    const roomBody = (input: Partial<Room>) => {
      const {id, propertyId, status, currentOccupantsCount, ...body} = input;
      return Object.fromEntries(Object.entries(body).map(([k,v]) => [k, ['area','price','deposit','electricityRate','waterRate'].includes(k) ? String(v) : v]));
    };
    const remote: RentalContextValue = {...value,
      resetDemo:unsupported,
      bookViewing:(roomId,scheduledAt)=>runChecked('/viewings','POST',{roomId,scheduledAt}),
      updateViewing:(id,status)=>runChecked('/viewings/'+id+'/status','PATCH',{status}),
      refreshUsers, blockUser, moderateRoom,
      addTenant: async input => {
        const person = await request<Tenant>('/tenants', 'POST', input);
        mutate(prev => ({ ...prev, tenants: [...prev.tenants, person] }));
        return person.id;
      },
      updateTenant: async (id, patch) => {
        if (typeof patch.note !== 'string') throw new Error('Chỉ có thể sửa ghi chú riêng của chủ trọ.');
        await request('/tenants/' + id + '/note', 'PATCH', { note: patch.note });
        mutate(prev => ({ ...prev, tenants: prev.tenants.map(person => person.id === id ? { ...person, note: patch.note! } : person) }));
      },
      toggleFavorite: async id => {
        if (!currentUser) return;
        const key = currentUser.id + ':' + id;
        if (favoriteWrites.current.has(key)) return;
        favoriteWrites.current.add(key);
        try {
          await runChecked('/favorites/' + id, currentUser.favorites?.includes(id) ? 'DELETE' : 'PUT');
        } finally {
          favoriteWrites.current.delete(key);
        }
      },
      addRoom: async input => {
        if (!input.propertyId) throw new Error('Chọn khu trọ cho phòng mới.');
        const room = roomNumbers(await request<Room>('/rooms', 'POST', { ...roomBody(input), propertyId: input.propertyId }));
        mutate(prev => ({ ...prev, rooms: [...prev.rooms.filter(item => item.id !== room.id), room] }));
        return room.id;
      },
      updateRoom:async(id,patch)=>{
        if ('currentOccupantsCount' in patch) {
          if (patch.currentOccupantsCount === undefined) throw new Error('Nhập số người đang ở.');
          const room = roomNumbers(await request<Room>('/rooms/'+id+'/occupants','PATCH',{count:patch.currentOccupantsCount}));
          mutate(prev=>({...prev,rooms:prev.rooms.map(r=>r.id===id?room:r)}));
          return;
        }
        const room=roomNumbers(await request<Room>('/rooms/'+id,'PATCH',roomBody(patch)));
        mutate(prev=>({...prev,rooms:prev.rooms.map(r=>r.id===id?room:r)}));
      },
      deleteRoom:id=>runChecked('/rooms/'+id,'DELETE'),
      setRoomStatus:(id,status,listed)=>runChecked('/rooms/'+id+'/status','PATCH',{status,listed}),
      createContract:input=>runChecked('/contracts','POST',{...input,monthlyRent:String(input.monthlyRent),deposit:String(input.deposit)}),
      rentOut:async()=>{throw new Error('Máy chủ yêu cầu lập hợp đồng từ tài khoản thuê đã xác minh; không thể tự tạo hợp đồng với khách thuê thủ công.');},
      vacateRoom:async()=>{throw new Error('Mở chi tiết hợp đồng để xác nhận kết thúc và nhập lý do.');},
      addInvoice: async (input, retrySafe, requestedContractId, roomRentalId) => {
        const contractId = roomRentalId ? undefined : requestedContractId ?? data.contracts.find(row => row.roomId === input.roomId && row.tenantId === input.tenantId && row.active)?.id;
        if (!roomRentalId && !contractId) throw new Error('Không tìm thấy hồ sơ có thể lập hóa đơn.');
        const invoice = invoiceNumbers(await request<Invoice>(retrySafe ? '/invoices/retry-safe' : '/invoices', 'POST', {
          ...(roomRentalId ? { roomRentalId } : { contractId }), period: input.period, dueDate: input.dueDate,
          electricityOld: String(input.electricityOld), electricityNew: String(input.electricityNew),
          waterOld: String(input.waterOld), waterNew: String(input.waterNew), other: String(input.other), otherNote: input.otherNote,
        }));
        mutate(prev => ({ ...prev, invoices: [invoice, ...prev.invoices.filter(row => row.id !== invoice.id)] }));
      },
      setInvoiceStatus: async (id,status,payment) => {
        if (status === 'paid') {
          await request('/invoices/'+id+'/pay','POST',{method:payment?.method ?? 'cash',idempotencyKey:payment?.idempotencyKey ?? createId('payment'),note:payment?.note ?? ''});
          try { await refresh(); } catch { actionAlert('Đã lưu trên máy chủ','Chưa tải lại được danh sách. Hãy bấm Đồng bộ dữ liệu; không gửi lại thao tác.'); }
          return;
        }
        await runChecked('/invoices/'+id+'/status','PATCH',{status});
      },
      addInquiry:input=>runChecked('/inquiries','POST',{roomId:input.roomId,message:input.message}),
      markInquiryContacted:id=>runChecked('/inquiries/'+id+'/status','PATCH',{status:'contacted'}),
      resolveInquiry:(id,status)=>runChecked('/inquiries/'+id+'/status','PATCH',{status}),
      addRepairRequest: async input => {
        const repair = await request<RepairRequest>('/repairs', 'POST', {
          roomId: input.roomId, description: input.description, ...(input.images?.length ? { images: input.images } : {}),
        });
        mutate(prev => ({ ...prev, repairRequests: [repair, ...prev.repairRequests.filter(row => row.id !== repair.id)] }));
      },
      updateRepairStatus:(id,status)=>runChecked('/repairs/'+id+'/status','PATCH',{status}),
    };
    return <RentalContext.Provider value={remote}>{children}</RentalContext.Provider>;
  }
  return <RentalContext.Provider value={value}>{children}</RentalContext.Provider>;
}

export function useRental() {
  const ctx = useContext(RentalContext);
  if (!ctx) {
    throw new Error('useRental must be used within RentalProvider');
  }
  return ctx;
}
