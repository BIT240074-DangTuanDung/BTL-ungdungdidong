const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// Exercise actual screen handlers/effects with controlled requests, not device rendering.
function mount(file, supplied = {}, props = {}, window = globalThis) {
  const slots = [];
  let cursor = 0, dirty = true, tree, focused = true;
  const effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => {
        const next = typeof value === 'function' ? value(slots[i]) : value;
        if (!Object.is(next, slots[i])) { slots[i] = next; dirty = true; }
      }];
    },
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useMemo(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
    useCallback(fn, deps) { return react.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!same(slots[i]?.deps, deps)) {
        const previous = slots[i];
        slots[i] = { deps };
        effects.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn(); });
      }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { FlatList: 'FlatList', ActivityIndicator: 'Spinner', View: 'View', ScrollView: 'ScrollView', Image: 'Image', AppState: props.appState, Share: { share: async data => props.share?.(data) },
      Pressable: 'Pressable', RefreshControl: 'RefreshControl', Modal: 'Modal', KeyboardAvoidingView: 'Keyboard',
      Platform: { OS: 'web' }, StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 375 }), Alert: { alert() {} } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeArea' },
    'expo-symbols': { SymbolView: 'Symbol' },
    'expo-router': {
      Stack: { Screen: 'StackScreen' },
      router: { push: route => props.push?.(route), navigate: route => props.navigate?.(route), canGoBack: () => false, replace() {} },
      useLocalSearchParams: () => props.routeParams ?? {},
      useIsFocused: () => focused,
      useFocusEffect: callback => react.useEffect(() => focused ? callback() : undefined, [callback, focused]),
    },
    '@/context/RentalContext': { useRental: () => ({ currentUser: { role: 'host' }, rooms: [], properties: [] }) },
    '@/components/Themed': { Text: 'Text', TextInput: 'Input' },
    '@/components/ui': { Card: 'Card', PrimaryButton: 'Button' },
    '@/components/RoomHub': { hub: {} },
    '@/components/RoomIllustration': { RoomIllustration: 'Illustration' },
    '@/components/ActionFeedback': { ActionFeedback: 'ActionFeedback' },
    '@/components/FeatureAccess': { FeatureAccess: 'FeatureAccess', useBackendFeatures: () => undefined },
    '@/components/CampaignDateTime': { CampaignDateTime: 'CampaignDateTime' },
    '@/components/TenancySigningPanel': { TenancySigningPanel: 'TenancySigningPanel' },
    '@/components/ContractSigningPanel': { __esModule: true, default: 'ContractSigningPanel', ContractSigningLink: 'ContractSigningLink' },
    '@/lib/action-feedback': { actionAlert() {}, showActionFeedback() {} },
    '@/components/RentalReviews': { PublicReviews: 'PublicReviews' },
    '@/hooks/useUnsavedChanges': { useUnsavedChanges: () => ({ markSaved() {}, markEdited() {}, confirmDiscard: action => action() }) },
    '@/hooks/useRequestReplay': { useRequestReplay: () => ({ pending: false, unavailable: false, submit: send => send() }) },
    './Themed': { Text: 'Text', TextInput: 'Input' },
    './ui': { Card: 'Card', PrimaryButton: 'Button' },
    './RoomHub': { hub: {}, MenuRow: 'MenuRow' },
    './MarketplaceRoomCard': { MarketplaceRoomCard: 'MarketplaceRoomCard' },
    './TenantRentalSummary': { TenantRentalSummary: 'TenantRentalSummary' },
    './FeatureAccess': { useBackendFeatures: () => undefined },
    './ContractSigningPanel': { ContractSigningLink: 'ContractSigningLink' },
    './ReferralHub': { useReferralTime: () => Date.now() },
    './RoomIllustration': { RoomIllustration: 'Illustration' },
    './format': { formatVnd: String },
    '@/lib/format': { formatVnd: String },
    '@/lib/marketplace': { listingLabels: {} },
    'lucide-react': {}, './style.css': {}, './api': {}, './AccountDeletionDialog': { AccountDeletionDialog: 'AccountDeletionDialog' },
    ...supplied,
  };
  function load(filename) {
    const source = fs.readFileSync(filename, 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const module = { exports: {} };
    const exposed = filename === 'admin-web/src/App.tsx' ? '\nexports.reviewRow = renderRow;'
      : filename === 'admin-web/src/AccountDeletionDialog.tsx' ? '\nexports.default = AccountDeletionDialog;'
      : filename === 'src/app/_layout.tsx' ? '\nexports.default = RootLayoutNav;'
      : filename === 'components/TenantRentalSummary.tsx' ? '\nexports.default = TenantRentalSummary;'
      : filename === 'components/RentalReviews.tsx' ? '\nexports.default = TenancyReview;'
      : filename === 'components/TenancySigningPanel.tsx' ? '\nexports.default = TenancySigningPanel;'
      : filename === 'components/OperatingExpenses.tsx' ? '\nexports.default = ' + (props.testForm ? 'ExpenseForm;' : 'OperatingExpenses;')
      : filename === 'components/ReferralHub.tsx' ? '\nexports.default = ({ expirations }) => useReferralTime(expirations);' : '';
    new Function('require', 'module', 'exports', 'window', js + exposed)(name => {
      assert.ok(name in modules, `Unexpected import: ${name}`);
      return modules[name];
    }, module, module.exports, window);
    return module.exports;
  }
  if (['src/app/room/new.tsx', 'src/app/properties.tsx', 'src/app/my-room/[id].tsx', 'src/app/invoice/new.tsx'].includes(file)) modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  if (file === 'components/ContractSigningPanel.tsx') modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  if (file === 'components/TenancySigningPanel.tsx') modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  if (file === 'components/OperatingExpenses.tsx') modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  if (file === 'components/RentalReviews.tsx') modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  if (['src/app/listing/[id].tsx', 'src/app/landlord-campaigns.tsx', 'src/app/invoice/new.tsx'].includes(file)) modules['@/lib/campaigns'] = load('lib/campaigns.ts');
  if (file === 'src/app/landlord-listings.tsx') modules['@/lib/marketplace'] = load('lib/marketplace.ts');
  if (file.startsWith('admin-web/')) modules['../../lib/presentation'] = load('lib/presentation.ts');
  if (['src/app/_layout.tsx', 'src/app/inquiry-request.tsx', 'src/app/room/new.tsx', 'src/app/invoice/new.tsx'].includes(file)) {
    modules['@/lib/navigation'] = load('lib/navigation.ts');
  }
  if (file === 'src/app/invoice/new.tsx') modules['@/lib/format'] = load('lib/format.ts');
  if (['src/app/listing/[id].tsx', 'components/ReferralHub.tsx'].includes(file)) {
    modules['@/lib/referrals'] = load('lib/referrals.ts');
  }
  if (file === 'components/ContractTermsPanel.tsx') modules['@/lib/contract-terms'] = load('lib/contract-terms.ts');
  if (file === 'components/TenantHomeScreen.tsx') {
    modules['@/lib/format'] = load('lib/format.ts');
    modules['@/lib/campaigns'] = load('lib/campaigns.ts');
    modules['@/lib/referrals'] = load('lib/referrals.ts');
  }
  const exports = load(file);
  function render() {
    cursor = 0; dirty = false;
    tree = exports.default(props);
    if (typeof tree?.type === 'function') tree = tree.type(tree.props);
    for (const effect of effects.splice(0)) effect();
    return tree;
  }
  function nodes(value) {
    if (!value || typeof value !== 'object') return [];
    if (Array.isArray(value)) return value.flatMap(nodes);
    return [value, ...['children', 'ListHeaderComponent', 'ListFooterComponent', 'ListEmptyComponent'].flatMap(key => nodes(value.props?.[key]))];
  }
  return {
    exports, render, nodes: (value = tree) => nodes(value),
    focus(value) { focused = value; dirty = true; },
    text: () => nodes(tree).filter(n => n.type === 'Text')
      .map(n => Array.isArray(n.props.children) ? n.props.children.join('') : n.props.children).join(' '),
    button: title => nodes(tree).find(n => n.type === 'Button' && n.props.title === title)?.props,
    async settle() {
      for (let i = 0; i < 8; i++) { if (dirty) render(); await new Promise(resolve => setImmediate(resolve)); }
      if (dirty) render();
      return tree;
    },
  };
}
const listing = id => ({ id, roomId: 'room-' + id, title: 'Room ' + id, price: '100', images: [], amenities: [], address: 'QA address' });

test('expense manager requires explicit removal confirmation and updates the report only after success', async () => {
  const calls = [];
  let changed = 0;
  const entry = { id: 'expense-1', title: 'Sơn cửa', amount: '150000.25', spentOn: '2025-08-01',
    version: 2, category: 'REPAIR', note: '', property: { name: 'Khu A' }, room: { code: '101' } };
  const ui = mount('components/OperatingExpenses.tsx', {
    '@/lib/backend': { request: async (...args) => { calls.push(args); } },
    '@/lib/contract-terms': { validDay: () => true }, '@/lib/ids': { createId: () => 'fixture-expense-key' },
    '@/hooks/useFinanceReport': {}, '@/lib/format': { formatDate: String },
  }, { entries: [entry], properties: [{ id: 'property-1', name: 'Khu A' }], rooms: [], onChanged: () => changed++ });
  ui.render();
  ui.button('Xóa khoản chi').onPress();
  await ui.settle();
  assert.equal(calls.length, 0);
  assert.match(ui.text(), /150.000,25/);
  ui.button('Hủy').onPress();
  await ui.settle();
  assert.equal(ui.button('Xác nhận xóa'), undefined);
  ui.button('Xóa khoản chi').onPress();
  await ui.settle();
  const confirm = ui.button('Xác nhận xóa');
  confirm.onPress(); confirm.onPress();
  await ui.settle();
  assert.deepEqual(calls, [['/landlord/finance/expenses/expense-1', 'DELETE', { version: 2, confirmed: true }]]);
  assert.equal(changed, 1);
});

test('expense form associates a repair explicitly and retries with the same request key', async () => {
  const writes = [];
  let saved = 0;
  const ui = mount('components/OperatingExpenses.tsx', {
    '@/lib/backend': { request: async (...args) => { writes.push(args); if (writes.length === 1) throw new Error('Mất kết nối'); } },
    '@/lib/contract-terms': { validDay: () => true }, '@/lib/ids': { createId: () => 'fixture-expense-key' },
    '@/hooks/useFinanceReport': { useFinanceReport: (path, account) => {
      if (!account) return {};
      assert.match(path, /roomId=room-1/);
      return { data: { items: [{ id: 'repair-1', description: 'Thay bóng đèn' }] } };
    } },
    '@/lib/format': { formatDate: String },
    './Themed': { Text: 'Text', TextInput: 'Input', useThemeColor: () => '#DDD' },
    './ui': { Card: 'Card', FieldLabel: 'Label', PrimaryButton: 'Button' },
  }, { testForm: true, properties: [{ id: 'property-1', name: 'Khu A' }], accountId: 'host', defaultProperty: 'property-1',
    rooms: [{ id: 'room-1', propertyId: 'property-1', code: '101' }], defaultRoom: '', onSaved: () => saved++ });
  ui.render();
  const fields = ui.nodes().filter(node => node.type === 'Input');
  fields[0].props.onChangeText('Thay bóng đèn');
  fields[1].props.onChangeText('150000,25');
  ui.button('Sửa chữa').onPress();
  ui.button('Phòng 101').onPress();
  await ui.settle();
  ui.button('Thay bóng đèn').onPress();
  await ui.settle();
  ui.button('Lưu khoản chi').onPress();
  await ui.settle();
  assert.match(ui.text(), /Mất kết nối/);
  ui.button('Lưu khoản chi').onPress();
  await ui.settle();
  assert.equal(saved, 1);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(writes[0][2].amount, '150000.25');
  assert.equal(writes[0][2].repairRequestId, 'repair-1');
});

test('finance screen sends the selected month, year, property and room to expenses and totals', async () => {
  const calls = [];
  let totals = { issued: '2000000', received: '1750000', expenses: '250000.25', net: '1499999.75', outstanding: '0', overdue: '0', pending: '0' };
  const ui = mount('components/RevenueTotals.tsx', {
    '@/context/RentalContext': { useRental: () => ({
      properties: [{ id: 'house-1', name: 'Khu A' }], rooms: [{ id: 'room-1', propertyId: 'house-1', code: '101' }],
    }) },
    '@/hooks/useFinanceReport': { currentFinanceMonth: () => '2026-11', useFinanceReport: (path, account) => {
      if (account) calls.push(path);
      return { data: path.startsWith('/landlord/finance?') ? totals : { items: [], hasMore: false }, reload() {} };
    } },
    '@/lib/format': { formatVnd: String, formatPeriod: String, INVOICE_STATUS_LABEL: {} },
    './OperatingExpenses': { OperatingExpenses: 'ExpenseList', formatFinanceMoney: String },
  }, { accountId: 'owner' });
  ui.render();
  assert.match(ui.text(), /Chênh lệch thu chi.*1499999.75/);
  ui.button('Khoản chi').onPress();
  await ui.settle();
  assert.equal(ui.button('Tất cả khu trọ'), undefined);
  assert.ok(calls.includes('/landlord/finance/expenses?month=2026-11&propertyId=house-1&page=1'));
  ui.button('Theo năm').onPress();
  ui.button('Khu A').onPress();
  await ui.settle();
  ui.button('Phòng 101').onPress();
  await ui.settle();
  assert.ok(calls.includes('/landlord/finance?year=2026&propertyId=house-1&roomId=room-1'));
  assert.ok(calls.includes('/landlord/finance/expenses?year=2026&propertyId=house-1&roomId=room-1&page=1'));
  totals = { ...totals, expenses: undefined, net: undefined };
  ui.render();
  assert.equal(ui.button('Khoản chi'), undefined);
  assert.ok(calls.includes('/landlord/finance/invoices?year=2026&propertyId=house-1&roomId=room-1&view=billed&page=1'));
});

test('public landlord directory paginates once per tap and refreshes on focus', async () => {
  const calls = [];
  let firstPage = { data: [{ userId: 'a', displayName: 'Chủ trọ mới duyệt' }], pagination: { nextCursor: 'next' } };
  const ui = mount('components/LandlordDirectory.tsx', {
    '@/lib/marketplace': { marketplaceEnabled: true },
    '@/lib/presentation': { displayText: (value, fallback) => value || fallback },
    '@/lib/backend': { requestPage: async path => {
      calls.push(path);
      return path.includes('cursor=') ? { data: [
        { userId: 'a', displayName: 'Chủ trọ mới duyệt' },
        { userId: 'b', displayName: 'Chủ trọ khác' },
      ] } : firstPage;
    } },
  });
  const owners = () => ui.nodes().filter(node => node.type === 'MenuRow').map(node => node.props.title);
  async function settleFocus() {
    ui.render();
    await new Promise(resolve => setTimeout(resolve, 0));
    await ui.settle();
  }
  await settleFocus();
  assert.match(ui.text(), /Danh sách chủ trọ/);
  assert.deepEqual(owners(), ['Chủ trọ mới duyệt']);
  const more = ui.button('Xem thêm chủ trọ').onPress;
  more();
  more();
  await ui.settle();
  assert.deepEqual(owners(), ['Chủ trọ mới duyệt', 'Chủ trọ khác']);
  assert.equal(calls.length, 2);
  ui.focus(false);
  await ui.settle();
  firstPage = { data: [{ userId: 'c', displayName: 'Chủ trọ vừa được duyệt' }] };
  ui.focus(true);
  await settleFocus();
  assert.deepEqual(owners(), ['Chủ trọ vừa được duyệt']);
  assert.equal(calls.at(-1), '/v1/public/landlords?limit=20');
});

test('Admin account deletion opens the same dialog with the linked account on each list', () => {
  const ui = mount('admin-web/src/App.tsx');
  const opened = [];
  const account = { id: 'account', username: 'qa', fullName: 'Hồ sơ thử', disabled: false };
  const rows = [
    ['users', { ...account, role: 'tenant' }, 'tenant'],
    ['tenants', { id: 'tenant-profile', fullName: account.fullName, user: account }, 'tenant'],
    ['landlords', { userId: account.id, displayName: account.fullName, user: account, status: 'APPROVED' }, 'host'],
  ];
  for (const [section, row, role] of rows) {
    const card = ui.exports.reviewRow(section, row, 0, () => {}, false, target => opened.push(target));
    const group = ui.nodes(card).find(node => node.type?.name === 'AccountRowActions');
    const button = ui.nodes(group.type(group.props)).find(node => node.props.children === 'Xóa vĩnh viễn');
    button.props.onClick();
    assert.equal(opened.at(-1).id, account.id);
    assert.equal(opened.at(-1).role, role);
  }
  const admin = ui.exports.reviewRow('users', { ...account, role: 'admin' }, 0, () => {}, false, () => assert.fail());
  const group = ui.nodes(admin).find(node => node.type?.name === 'AccountRowActions');
  assert.equal(group.type(group.props), null);
  const unlinked = ui.exports.reviewRow('tenants', { id: 'profile', fullName: account.fullName }, 0, () => {}, false, () => assert.fail());
  assert.ok(!ui.nodes(unlinked).some(node => node.type?.name === 'AccountRowActions'));
});

test('Admin account deletion requires the checkbox and password and submits only once', async () => {
  const account = { id: 'account', role: 'tenant', username: 'qa', fullName: 'Người thuê thử', disabled: false };
  const writes = [];
  let finish;
  let deleted = 0;
  const ui = mount('admin-web/src/AccountDeletionDialog.tsx', { './api': {
    api: async (path, method, body) => {
      if (!method) return { account, eligible: true, blockers: [] };
      writes.push({ path, method, body });
      return new Promise(resolve => { finish = resolve; });
    },
  } }, { target: account, roleLabel: 'Người thuê', deleted: () => deleted++ });
  await ui.settle();
  const node = (type, inputType) => ui.nodes().find(item => item.type === type && item.props.type === inputType);
  const submit = () => node('form').props.onSubmit({ preventDefault() {} });
  node('textarea').props.onChange({ target: { value: 'Dọn hồ sơ thử' } });
  node('input', 'password').props.onChange({ target: { value: 'qa-only' } });
  await ui.settle();
  submit();
  assert.equal(writes.length, 0);
  node('input', 'checkbox').props.onChange({ target: { checked: true } });
  await ui.settle();
  submit();
  submit();
  assert.deepEqual(writes, [{ path: '/admin/users/account', method: 'DELETE',
    body: { confirmation: 'XÓA', reason: 'Dọn hồ sơ thử', password: 'qa-only' } }]);
  await ui.settle();
  assert.ok(ui.nodes().some(item => item.type === 'button' && item.props.children === 'Đang xóa…' && item.props.disabled));
  finish({ deleted: true });
  await ui.settle();
  assert.equal(deleted, 1);
});

test('host contracts group owned rooms, including rooms without a contract', async () => {
  const owned = { id: 'property', name: 'Khu A' };
  const contract = { id: 'lease', roomId: 'r1', tenantId: 'tenant', active: true, tenant: { fullName: 'Người thuê A' } };
  const ui = mount('src/app/(tabs)/contracts.tsx', {
    '@/context/RentalContext': { useRental: () => ({ currentUser: { id: 'host', role: 'host' }, properties: [owned],
      rooms: [{ id: 'r1', propertyId: 'property', code: '101' }, { id: 'r2', propertyId: 'property', code: '102' },
        { id: 'outside', propertyId: 'unowned', code: '999' }], tenantById() {} }) },
    '@/lib/backend': { backendUrl: 'qa', list: async () => [contract] },
  });
  await ui.settle();
  assert.match(ui.text(), /Khu A.*Phòng 101.*Người thuê A.*Phòng 102.*Chưa có hợp đồng/);
  assert.doesNotMatch(ui.text(), /999/);
  ui.nodes().find(node => node.props?.accessibilityLabel === 'Hợp đồng phòng 101').props.onPress();
  await ui.settle();
  assert.equal(ui.nodes().find(node => node.type === 'ContractSigningLink').props.contractId, 'lease');
  ui.nodes().find(node => node.props?.accessibilityLabel === 'Tìm phòng, khu trọ hoặc người thuê').props.onChangeText('102');
  await ui.settle();
  assert.match(ui.text(), /Phòng 102/);
  assert.doesNotMatch(ui.text(), /Phòng 101/);
});

test('private room services wait for an active stay and use the scoped room identifier', async () => {
  const hits = [], routeCalls = [];
  const contract = { id: 'owned-lease', roomId: 'room', tenantId: 'mine', active: true, startDate: '2026-11-20' };
  const room = { id: 'room', code: '101', price: 100, currentOccupantsCount: 2, maxOccupants: 3 };
  const roomData = { room: { id: 'room', property: { name: 'Khu A', address: 'QA' } }, endedAt: null, startedAt: contract.startDate };
  function screen(active) {
    return mount('src/app/my-room/[id].tsx', {
      '@/components/TenantHousehold': { TenantHousehold: 'Household' },
      '@/components/TenantDepartureRequest': { TenantDepartureRequest: 'DepartureRequest' },
      '@/lib/format': { formatVnd: String, formatDate: String },
      '@/context/RentalContext': { useRental: () => ({ currentUser: { id: 'actor', role: 'tenant', tenantId: 'mine' } }) },
      '@/lib/backend': {
        list: async path => {
          hits.push(path);
          return path.includes('/tenancies/me') ? [{ ...roomData, endedAt: active ? null : '2026-11-21' }]
            : [contract, { ...contract, id: 'foreign-lease', tenantId: 'other' }];
        },
        request: async path => { hits.push(path); return room; }, roomNumbers: data => data,
      },
    }, { routeParams: { id: 'room' }, navigate: route => routeCalls.push(route) });
  }
  const forbidden = screen(false);
  await forbidden.settle();
  assert.deepEqual(hits, ['/v1/tenancies/me']);
  assert.doesNotMatch(forbidden.text(), /Dịch vụ phòng trọ/);
  const allowed = screen(true);
  await allowed.settle();
  assert.match(allowed.text(), /Dịch vụ phòng trọ/);
  const links = allowed.nodes().filter(node => node.type === 'ContractSigningLink');
  assert.deepEqual(links.map(node => node.props.contractId), ['owned-lease']);
  allowed.nodes().find(node => node.type === 'Pressable' && node.props.children?.[1]?.props.children === 'Hóa đơn').props.onPress();
  await allowed.settle();
  allowed.button('Xem hóa đơn của phòng').onPress();
  assert.deepEqual(routeCalls, [{ pathname: '/invoices', params: { roomId: 'room' } }]);
});

test('roommate review reads and writes by room, then displays the saved rating', async () => {
  const path = '/v1/tenancies/rooms/room-a/my-review';
  const calls = [];
  const ui = mount('components/RentalReviews.tsx', {
    'react-native': { TextInput: 'Input', View: 'View' },
    '@/lib/backend': {
      BackendError: Error,
      request: async (path, method = 'GET', data) => {
        calls.push([path, method, data]);
        return method === 'GET'
          ? { review: null, tenancyId: 'my-stay' }
          : { rating: data.rating, comment: data.comment };
      },
    },
  }, { roomId: 'room-a' });
  await ui.settle();
  assert.equal(ui.button('Gửi đánh giá').disabled, true);
  ui.button('4★').onPress();
  ui.nodes().find(node => node.type === 'Input').props.onChangeText('Phòng sạch');
  await ui.settle();
  const submit = ui.button('Gửi đánh giá');
  submit.onPress();
  submit.onPress();
  await ui.settle();
  assert.deepEqual(calls, [
    [path, 'GET', undefined],
    [path, 'POST', { rating: 4, comment: 'Phòng sạch', tenancyId: 'my-stay' }],
  ]);
  assert.match(ui.text(), /★★★★ · Đã gửi đánh giá.*Phòng sạch/);
});

test('invoice save works with the keyboard open, retains values after a failed write and waits for confirmed success', async () => {
  const charges = [], room = { id: 'room', status: 'occupied', code: '101', electricityRate: 3200, waterRate: 8000 };
  const contract = { id: 'lease', tenantId: 'tenant', monthlyRent: '2500000', startDate: '2020-01-01' };
  const activation = { code: 'EFFECTIVE', canInvoice: true };
  const ui = mount('src/app/invoice/new.tsx', {
    '@/components/Themed': { Text: 'Text', TextInput: 'Input', useThemeColor: () => '#111' },
    '@/components/FeatureAccess': { useBackendFeatures: () => ({ invoiceRetrySafe: true }) },
    '@/lib/backend': { backendUrl: 'http://qa.invalid/api' },
    '@/hooks/useFinanceReport': { useFinanceReport: (path, account) => {
      assert.equal(path, '/rooms/room/invoice-context');
      assert.equal(account, 'host');
      return { data: { contract, activation }, loading: false };
    } },
    '@/context/RentalContext': { useRental: () => ({
      userRole: 'host', rooms: [room], invoices: [], roomById: () => room,
      currentUser: { id: 'host' },
      tenantById: () => undefined,
      addInvoice: async (data, safe, id) => {
        charges.push([data, safe, id]);
        if (charges.length === 1) throw new Error('Chưa nhận được phản hồi.');
      },
    }) },
  });
  const initial = ui.render();
  assert.equal(ui.nodes(initial).find(node => node.type === 'ScrollView').props.keyboardShouldPersistTaps, 'handled');
  const inputs = ui.nodes().filter(node => node.type === 'Input');
  inputs[3].props.onChangeText('10');
  await ui.settle();
  const submit = ui.button('Lưu hóa đơn chưa thu');
  submit.onPress();
  submit.onPress();
  await ui.settle();
  assert.equal(charges.length, 1);
  assert.equal(charges[0][0].electricityNew, 10);
  assert.equal(charges[0][0].tenantId, 'tenant');
  assert.equal(charges[0][1], true);
  assert.equal(charges[0][2], contract.id);
  assert.equal(ui.nodes().filter(node => node.type === 'Input')[3].props.value, '10');
  assert.match(ui.text(), /Chưa nhận được phản hồi/);
  ui.button('Lưu hóa đơn chưa thu').onPress();
  await ui.settle();
  assert.deepEqual(charges[1], charges[0]);
  assert.match(ui.text(), /Hóa đơn đã được lưu/);
});

test('Marketplace keeps the latest filter response and normalizes leading zeroes', async () => {
  let resolveOld;
  const started = [];
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: path => {
      started.push(new URL(path, 'http://test.invalid').searchParams);
      if (started.length === 1) return new Promise(resolve => { resolveOld = resolve; });
      return Promise.resolve({ data: [listing('new')], pagination: { nextCursor: null } });
    },
  } });
  ui.render();
  ui.button('Bộ lọc').onPress();
  ui.render();
  ui.nodes().find(node => node.props?.accessibilityLabel === 'Giá thấp nhất').props.onChangeText('0000100');
  ui.render();
  ui.button('Áp dụng bộ lọc').onPress();
  await ui.settle();
  assert.equal(started[1].get('minPrice'), '100');
  resolveOld({ data: [listing('old')], pagination: { nextCursor: 'old-cursor' } });
  await ui.settle();
  assert.deepEqual(ui.nodes().find(node => node.type === 'FlatList').props.data.map(row => row.id), ['new']);
  assert.equal(ui.button('Xem thêm'), undefined);
});

function mountContract(role, send, overrides = {}) {
  const details = {
    id: 'lease', roomId: 'room-1', tenantId: 'tenant-1', active: true,
    startDate: '2025-01-01T00:00:00.000Z', endDate: '2025-06-01T00:00:00.000Z',
    monthlyRent: '2400000', deposit: '500000', acknowledgedAt: null,
    room: { code: 'P101', property: { name: 'Khu trọ A', address: 'Địa chỉ QA' } },
    tenant: { fullName: 'Người thuê QA' },
    ...overrides,
  };
  const user = { id: role };
  return mount('src/app/contract/[id].tsx', {
    'react-native': {
      ActivityIndicator: 'Spinner', KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal',
      Platform: { OS: 'ios' }, ScrollView: 'ScrollView', StyleSheet: { create: value => value }, View: 'View',
    },
    '@/components/ui': { Card: 'Card', FieldLabel: 'Text', PrimaryButton: 'Button' },
    '@/components/ContractTermsPanel': { __esModule: true, default: 'ContractTermsPanel' },
    '@/context/RentalContext': {
      useRental: () => ({ userRole: role, currentUser: user, roomById() {}, tenantById() {}, async refresh() {} }),
    },
    '@/lib/backend': {
      backendUrl: 'https://api.test', BackendError: class extends Error {},
      request: async (path, method, body) => method ? send(path, method, body) : details,
    },
  }, { routeParams: { id: details.id } });
}

test('versioned contract detail uses the terms panel and hides legacy writes', async () => {
  for (const role of ['host', 'tenant']) {
    const ui = mountContract(role, () => assert.fail('Legacy write'), { termsAvailable: true, versioned: true });
    await ui.settle();
    const panel = ui.nodes().find(node => node.type === 'ContractTermsPanel');
    assert.equal(panel.props.party, role === 'host' ? 'HOST' : 'TENANT');
    assert.equal(ui.button('Ghi nhận kết thúc hợp đồng'), undefined);
    assert.equal(ui.button('Xác nhận đã nhận hợp đồng'), undefined);
  }
});

test('signing confirmation submits the declaration the tenant actually saw and refreshes the result', async () => {
  const writes = [];
  const old = {
    id: 'original', revision: 1, declarationHash: 'a'.repeat(64), signedOn: '2025-01-02',
    signedStartOn: '2025-01-03', signedEndOn: '2025-02-03', reference: 'Hồ sơ QA', decision: null, reason: null,
  };
  let current = old;
  const ui = mount('components/ContractSigningPanel.tsx', {
    '@/components/FeatureAccess': { useBackendFeatures: () => ({ contractSigning: true }) },
    '@/lib/backend': {
      BackendError: class extends Error {},
      request: async (path, method, body) => {
        if (!method) return { state: current.decision ?? 'AWAITING_TENANT', current, history: [current], canRecord: false, canRespond: !current.decision };
        writes.push({ path, body });
        current = { ...old, decision: 'CONFIRMED' };
        return current;
      },
    },
  }, { id: 'contract', startDate: '2025-01-03' });
  await ui.settle();
  assert.equal(ui.nodes().find(node => node.type?.name === 'SigningRecord').props.row.reference, 'Hồ sơ QA');
  assert.equal(ui.button('Ghi nhận đã ký hợp đồng'), undefined);
  assert.match(ui.text(), /Để ý trước khi chọn/);
  ui.button('Đã ký').onPress();
  ui.button('Đã ký').onPress();
  await ui.settle();
  assert.deepEqual(writes, [{ path: '/v1/contracts/contract/signing-records/original/response',
    body: { decision: 'CONFIRMED', declarationHash: old.declarationHash, reason: null } }]);
  assert.match(ui.text(), /Đã lưu xác nhận/);
  assert.match(ui.text(), /Đã ký – Có hiệu lực/);
  assert.equal(ui.button('Xác nhận đã ký hợp đồng'), undefined);
});

test('tenant can sign first in a room without an electronic contract and duplicate taps send once', async () => {
  const path = '/v1/tenancy-signing/rooms/room-a/signing';
  const calls = [];
  const row = { id: 'signing', name: 'Người đang ở', host: null, tenant: null, expectedChoiceId: null, requestId: 'req' };
  const data = { roomCode: 'P101', ownerName: 'Chủ trọ', available: [], signings: [row] };
  const ui = mount('components/TenancySigningPanel.tsx', {
    '@/lib/backend': {
      BackendError: class extends Error {}, WriteOutcomeUnknownError: class extends Error {},
      request: async (url, method, payload) => {
        if (!method) { assert.equal(url, path); return data; }
        calls.push({ url, payload });
        return { ...data, signings: [{ ...row, tenant: 'SIGNED' }] };
      },
    },
  }, { roomId: 'room-a' });
  await ui.settle();
  assert.match(ui.text(), /Chờ xác nhận.*Để ý trước khi chọn/);
  const save = ui.button('Đã ký');
  save.onPress(); save.onPress();
  await ui.settle();
  assert.deepEqual(calls, [{ url: path + '/signing/choice', payload: { requestId: 'req', expectedChoiceId: null, choice: 'SIGNED' } }]);
  assert.match(ui.text(), /Chủ trọ · Chờ xác nhận.*Bạn · Đã ký/);
  assert.doesNotMatch(ui.text(), /Có hiệu lực/);
});

test('contract terms panel sends only the viewed version ID and hash once', async () => {
  const calls = [], oldHash = 'a'.repeat(64);
  const content = { landlord: { name: 'QA', address: 'A' }, tenant: { name: 'QA', address: 'B' },
    room: { code: 'P1', property: 'QA', address: 'C' }, startDate: '2025-01-01', endDate: '2025-06-01',
    billing: { rent: '1000', deposit: '0', electricity: '1', water: '1' }, clauses: {}, documentRef: 'QA-signed' };
  const old = { id: 'old', number: 1, publishedAt: '2025-01-02T00:00:00Z', contentHash: oldHash, content, receipts: [] };
  const current = { ...old, id: 'current', number: 2, contentHash: 'b'.repeat(64), receipts: [] };
  const ui = mount('components/ContractTermsPanel.tsx', {
    'react-native': { ActivityIndicator: 'Spinner', StyleSheet: { create: value => value }, View: 'View' },
    '@/components/ContractTermsFields': { ContractField: 'Input', ContractTermsFields: 'Fields', ContractTermsPreview: 'Preview' },
    '@/lib/ids': { createId: () => 'test-request-id' },
    '@/lib/backend': { BackendError: class extends Error {}, request: async (path, method, body) => {
      if (!method) return { writable: true, lifecycle: 'ACTIVE', today: '2025-02-01', versions: [current, old], changes: [], handovers: [] };
      calls.push([path, method, body]);
      old.receipts = [{ receivedAt: '2025-02-01T00:00:00Z' }];
    } },
  }, { contract: { id: 'contract' }, party: 'TENANT', actorId: 'tenant',
    onUpdated() { assert.fail('Receipt should not refresh the entire contract or account'); } });
  await ui.settle();
  ui.button('Xem bản 1').onPress();
  await ui.settle();
  const button = ui.button('Xác nhận đã nhận bản 1');
  button.onPress();
  button.onPress();
  await ui.settle();
  assert.deepEqual(calls, [['/v1/contracts/contract/versions/old/receipt', 'POST', { hash: oldHash }]]);
  assert.equal(ui.button('Xác nhận đã nhận bản 1'), undefined);
});

test('contract tenant can acknowledge receipt once and immediately sees confirmation', async () => {
  const calls = [];
  const ui = mountContract('tenant', (...args) => {
    calls.push(args);
    return { acknowledgedAt: '2025-01-10T00:00:00.000Z' };
  });
  ui.render();
  await ui.settle();
  assert.match(ui.text(), /500000/);
  assert.equal(ui.button('Ghi nhận kết thúc hợp đồng'), undefined);
  const acknowledge = ui.button('Xác nhận đã nhận hợp đồng').onPress;
  acknowledge();
  acknowledge();
  await ui.settle();
  assert.deepEqual(calls, [['/contracts/lease/acknowledgment', 'POST', {}]]);
  assert.match(ui.text(), /Đã xác nhận nhận hợp đồng ngày 10\/01\/2025/);
  assert.equal(ui.button('Xác nhận đã nhận hợp đồng'), undefined);
});

test('contract host must open the confirmation dialog and enter a reason before closing', async () => {
  const calls = [];
  const ui = mountContract('host', (...args) => {
    calls.push(args);
    return { active: false, endDate: '2025-06-01T00:00:00.000Z' };
  });
  const modal = () => ui.nodes().find(node => node.type === 'Modal').props;
  ui.render();
  await ui.settle();
  assert.equal(modal().visible, false);
  assert.equal(ui.button('Xác nhận đã nhận hợp đồng'), undefined);
  ui.button('Ghi nhận kết thúc hợp đồng').onPress();
  await ui.settle();
  assert.equal(modal().visible, true);
  assert.equal(ui.button('Xác nhận kết thúc').disabled, true);
  ui.nodes().find(node => node.type === 'Input').props.onChangeText('  Đã bàn giao phòng  ');
  await ui.settle();
  const confirm = ui.button('Xác nhận kết thúc');
  assert.equal(confirm.disabled, false);
  confirm.onPress();
  confirm.onPress();
  await ui.settle();
  assert.deepEqual(calls, [['/contracts/lease/end', 'POST', { endDate: '2025-06-01', reason: 'Đã bàn giao phòng' }]]);
  assert.equal(modal().visible, false);
  assert.match(ui.text(), /Đã ghi nhận kết thúc hợp đồng/);
});

test('startup shows loading and a retry for verification errors before mounting private routes', () => {
  const state = { ready: false, currentUser: null, sessionError: '', retrySession() { retries++; } };
  let retries = 0;
  const theme = { colors: {} };
  const Stack = Object.assign(() => null, { Screen: 'StackScreen', Protected: 'Protected' });
  let live;
  const history = [];
  const ui = mount('src/app/_layout.tsx', {
    'expo-router': { Stack, ThemeProvider: 'ThemeProvider', DefaultTheme: theme, DarkTheme: theme,
      useNavigationContainerRef: () => ({ getRootState: () => live }),
      router: { dismissTo: route => history.push(route) } },
    'expo-font': {}, 'expo-splash-screen': { preventAutoHideAsync() {} }, 'react-native-reanimated': {},
    '@/components/useColorScheme': { useColorScheme: () => 'light' },
    '@/constants/Colors': { __esModule: true, default: { light: {} } },
    '@/lib/backend': { backendUrl: 'https://api.test' },
    '@/lib/marketplace': { marketplaceEnabled: true },
    '@/context/RentalContext': { useRental: () => state },
  });
  ui.render();
  assert.match(ui.text(), /Đang kiểm tra phiên đăng nhập/);
  assert.equal(ui.nodes().some(node => node.type === 'StackScreen'), false);

  state.ready = true;
  state.sessionError = 'Không thể kết nối máy chủ';
  ui.render();
  assert.match(ui.text(), /Không thể kết nối máy chủ/);
  ui.button('Thử lại').onPress();
  assert.equal(retries, 1);

  state.sessionError = '';
  ui.render();
  assert.equal(ui.nodes().find(node => node.type === 'StackScreen').props.name, 'auth/login');

  function hasScreen(node, name) {
    if (Array.isArray(node)) return node.some(child => hasScreen(child, name));
    if (!node || (node.type === 'Protected' && !node.props.guard)) return false;
    if (node.type === 'StackScreen') return node.props.name === name;
    return node.props?.children ? hasScreen(node.props.children, name) : false;
  }
  for (const role of [null, 'tenant', 'host', 'viewer', 'admin']) {
    state.currentUser = role ? { role } : null;
    const tree = ui.render();
    assert.equal(hasScreen(tree, 'auth/login'), role === null, String(role));
    assert.equal(hasScreen(tree, '(tabs)'), role !== null, String(role));
    assert.equal(hasScreen(tree, 'landlord/[id]'), true, String(role));
    assert.equal(hasScreen(tree, 'referrals'), false, String(role));
    assert.equal(hasScreen(tree, 'landlord-referrals'), false, String(role));
    assert.equal(hasScreen(tree, 'tenants'), role === 'host', String(role));
    const inactiveRoleGroup = ui.nodes().find(node => node.type === 'Protected' && !node.props.guard
      && [].concat(node.props.children).some(child => child?.props?.name === (role === 'host' ? 'referrals' : 'tenants')));
    assert.equal(inactiveRoleGroup?.props.redirectTo, role ? '/(tabs)' : '/auth/login');
  }
  const screenNames = new Map(ui.nodes().filter(node => node.type === 'StackScreen').map(node => [node.props.name, node.props.options?.title]));
  for (const file of fs.readdirSync('src/app', { recursive: true }).map(file => file.replaceAll('\\', '/'))) {
    if (!file.endsWith('.tsx') || /^(?:\(tabs\)\/|_layout\.|\+html\.)/.test(file)) continue;
    assert.ok(screenNames.get(file.replace(/\.tsx$/, '')), file);
  }
  assert.equal(screenNames.get('landlord/[id]'), 'Thông tin chủ trọ');
  assert.equal(ui.exports.unstable_settings.anchor, '(tabs)');
  const options = ui.nodes().find(node => node.type === Stack).props.screenOptions;
  const landlord = { key: 'landlord', name: 'landlord/[id]' };
  const direct = options({ route: landlord, navigation: { goBack: () => history.push('back') } });
  assert.equal(direct.headerBackButtonDisplayMode, 'minimal');
  const back = direct.headerLeft().props;
  assert.equal(back.accessibilityLabel, 'Quay lại');
  live = { routes: [landlord] }; back.onPress();
  live = { routes: [{ state: { routes: [{ key: 'source', name: 'listing/[id]' }, landlord] } }] }; back.onPress();
  live = { routes: [{ key: 'source', name: 'auth/login' }, landlord] }; back.onPress();
  assert.deepEqual(history, ['/find-room', 'back', '/find-room']);
});

test('host invoice and contract shortcuts retain routes without adding tab buttons', () => {
  const state = { userRole: 'host' };
  const Tabs = Object.assign(() => null, { Screen: 'TabScreen' });
  const ui = mount('src/app/(tabs)/_layout.tsx', {
    'expo-router': { Tabs },
    'expo-symbols': { SymbolView: 'Symbol' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeArea' },
    '@/components/useClientOnlyValue': { useClientOnlyValue: (_server, client) => client },
    '@/components/useColorScheme': { useColorScheme: () => 'light' },
    '@/constants/Colors': { __esModule: true, default: { light: {} } },
    '@/context/RentalContext': { useRental: () => state },
  });
  const options = name => ui.nodes().find(node => node.type === 'TabScreen' && node.props.name === name).props.options;
  ui.render();
  for (const name of ['invoices', 'contracts']) {
    assert.equal(options(name).href, undefined);
    assert.equal(options(name).tabBarButton(), null);
    assert.equal(options(name).tabBarItemStyle.display, 'none');
  }
  state.userRole = 'tenant';
  ui.render();
  assert.equal(options('invoices').tabBarButton, undefined);
  assert.equal(options('contracts').tabBarButton, undefined);
  state.userRole = 'viewer';
  ui.render();
  assert.equal(options('contracts').href, null);
});

test('navigation keeps valid identifiers, preserves allowed continuations and rejects arbitrary links', () => {
  const actions = [];
  let past = true;
  const ui = mount('lib/navigation.ts', { 'expo-router': { router: {
    canGoBack: () => past, back: () => actions.push('back'), replace: action => actions.push(action),
  } } });
  const { backOrReplace, signInDestination, notificationDestination, stackBackDestination } = ui.exports;
  const id = '00000000-0000-4000-8000-000000000001';
  assert.deepEqual(signInDestination('/listing/' + id, 'tenant'), { pathname: '/listing/[id]', params: { id } });
  assert.equal(signInDestination('/auth/invitation', 'tenant'), '/auth/invitation');
  assert.equal(signInDestination('/auth/invitation', 'admin'), '/(tabs)');
  assert.equal(signInDestination('https://example.invalid', 'host'), '/(tabs)');
  assert.equal(notificationDestination('/api/users'), undefined);
  assert.equal(notificationDestination('/notifications'), undefined);
  assert.deepEqual(notificationDestination('/contract/' + id), { pathname: '/contract/[id]', params: { id } });
  assert.equal(stackBackDestination('tenant/new', 'host', true), '/tenants');
  assert.equal(stackBackDestination('invoice/[id]', 'tenant', true), '/invoices');
  assert.equal(stackBackDestination('room/[id]', 'host', true), '/rooms');
  assert.equal(stackBackDestination('auth/verify-email', 'host', true), '/account');
  backOrReplace('/find-room');
  past = false;
  backOrReplace('/find-room');
  assert.deepEqual(actions, ['back', '/find-room']);
});

test('notification display keeps reference codes and localizes legacy messages with internal room IDs', () => {
  const { notificationBody } = mount('lib/presentation.ts').exports;
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(notificationBody(`Hợp đồng cho phòng ${id} đã được tạo.`), 'Hợp đồng thuê phòng đã được lập.');
  assert.equal(notificationBody(`Yêu cầu cho phòng ${id} hiện ở trạng thái accepted.`), 'Yêu cầu đã được chấp nhận.');
  assert.equal(notificationBody('Lịch xem phòng A101 hiện ở trạng thái confirmed.'), 'Lịch xem phòng A101 đã được xác nhận.');
  assert.equal(notificationBody('Trạng thái yêu cầu sửa chữa: future_status.'), 'Yêu cầu sửa chữa đã được cập nhật.');
  assert.equal(notificationBody('Mã đối soát AB12.'), 'Mã đối soát AB12.');
});

test('the signed-in landing screen selects the existing dashboard for each role', () => {
  const state = { userRole: 'tenant' };
  const ui = mount('src/app/(tabs)/index.tsx', {
    'expo-router': { Redirect: 'Redirect' },
    '@/components/HomeScreens': { default: 'LegacyHome', HostDashboard: 'HostDashboard' },
    '@/components/MarketplaceExplore': { __esModule: true, default: 'MarketplaceExplore' },
    '@/components/TenantHomeScreen': { __esModule: true, default: 'TenantHome' },
    '@/context/RentalContext': { useRental: () => state },
    '@/lib/marketplace': { marketplaceEnabled: true },
  });
  assert.equal(ui.render().type, 'TenantHome');
  state.userRole = 'host';
  assert.equal(ui.render().type, 'HostDashboard');
  state.userRole = 'admin';
  assert.equal(ui.render().props.href, '/profile');
});

function rentalSummary(request, currentUser = { id: 'tenant', role: 'tenant' }, rental = {}) {
  if (currentUser === 'guest') currentUser = null;
  class BackendError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const ui = mount('components/TenantRentalSummary.tsx', {
    'react-native': { View: 'View', Pressable: 'Pressable' },
    '@/context/RentalContext': { useRental: () => ({ currentUser, ...rental }) },
    '@/lib/backend': { BackendError, request: path => request(path, BackendError), list: path => request(path, BackendError) },
  });
  return ui;
}

const currentStay = {
  id: 'stay', startedAt: '2026-11-01T00:00:00Z', endedAt: null,
  room: { id: 'room', code: 'QA-101', property: { name: 'Khu QA', address: '12 đường QA' } },
};

test('Phòng trọ của tôi makes no private API calls for guests', async () => {
  const ui = rentalSummary(() => assert.fail('Guest sent a private request'), 'guest');
  assert.equal(await ui.settle(), null);
});

test('Phòng trọ của tôi shows confirmed empty state and ignores ended stays', async () => {
  const paths = [];
  const ui = rentalSummary(async path => {
    paths.push(path);
    return path.endsWith('/invitations') ? [] : [{ ...currentStay, endedAt: '2026-11-02T00:00:00Z' }];
  });
  await ui.settle();
  assert.deepEqual(paths, ['/v1/tenancies/me', '/v1/tenancies/me/invitations']);
  assert.match(ui.text(), /Bạn từng thuê phòng/);
  assert.doesNotMatch(ui.text(), /QA-101/);
});

test('an invitation or account-data error does not hide the current room', async () => {
  const ui = rentalSummary(async (path, BackendError) => {
    if (path.endsWith('/invitations')) throw new BackendError(404, 'QA endpoint not found.');
    return [currentStay];
  }, undefined, { dataError: 'Unrelated account refresh failure' });
  await ui.settle();
  assert.match(ui.text(), /Phòng QA-101 · Khu QA/);
  assert.match(ui.text(), /Chưa tải được mã mời/);
  assert.doesNotMatch(ui.text(), /Unrelated account refresh failure/);
  assert.ok(ui.button('Thử lại'));
});

test('rental overview identifies pending requests and keeps every active room', async () => {
  const pending = rentalSummary(async () => [], undefined, { inquiries: [{ userId: 'tenant', status: 'contacted' }] });
  await pending.settle();
  assert.match(pending.text(), /Đang chờ chủ trọ xác nhận/);
  assert.ok(pending.button('Theo dõi yêu cầu thuê'));

  const secondStay = { ...currentStay, id: 'stay2', room: { ...currentStay.room, id: 'second', code: 'QA-202' } };
  const active = rentalSummary(async path => path.endsWith('/invitations') ? [] : [currentStay, secondStay],
    { id: 'tenant', role: 'tenant', tenantId: 'resident' },
    { contracts: [{ id: 'lease', tenantId: 'resident', roomId: currentStay.room.id, active: true }] });
  await active.settle();
  assert.match(active.text(), /QA-101/);
  assert.match(active.text(), /QA-202/);
  assert.ok(active.button('Xem hợp đồng'));
  assert.doesNotMatch(active.text(), /Bạn chưa có phòng đang thuê/);
});

test('tenant home keeps the real invoice and rental summary available when Marketplace fails', async () => {
  const calls = [];
  const account = { currentUser: { id: 'tenant', role: 'tenant', tenantId: 'resident', fullName: 'Nguyễn An' }, rooms: [],
    contracts: [{ tenantId: 'resident', active: true }], invoices: [
      { id: 'ours', tenantId: 'resident', period: '2026-11', total: '1750000', status: 'unpaid' },
      { id: 'another', tenantId: 'private', period: '2026-11', total: '9999999', status: 'unpaid' },
    ] };
  const ui = mount('components/TenantHomeScreen.tsx', {
    '@/context/RentalContext': { useRental: () => account },
    '@/lib/backend': { request: async path => { calls.push(path); throw new Error('Kết nối bị gián đoạn'); } },
  });
  await ui.settle();
  assert.deepEqual(calls, ['/v1/public/listings?cursor=&limit=10&sort=newest']);
  assert.ok(ui.nodes().some(node => node.props?.error === 'Kết nối bị gián đoạn'));
  assert.match(ui.text(), /1\.750\.000/);
  assert.doesNotMatch(ui.text(), /9\.999\.999|Ưu đãi và quảng cáo|Hoa hồng/);
  assert.ok(ui.nodes().some(node => node.type === 'TenantRentalSummary'));
  assert.ok(ui.button('Xem chi tiết hóa đơn'));
});

test('tenant home shows valid ads and shares resident programs without calling referral APIs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const endsAt = new Date(Date.now() + 60000).toISOString();
  const expired = new Date(Date.now() - 60000).toISOString();
  const calls = [];
  const pushed = [];
  const shared = [];
  let onAppState;
  const appState = { currentState: 'active', addEventListener(_event, handler) {
    onAppState = handler;
    return { remove() { onAppState = undefined; } };
  } };
  const ad = { listing: null, property: { id: 'empty', name: 'Khu chưa có phòng', address: 'Địa chỉ công khai' },
    campaign: { id: 'ad', kind: 'ADVERTISEMENT', title: 'Quảng cáo khu trọ', endsAt, firstMonthRent: null } };
  const ui = mount('components/TenantHomeScreen.tsx', {
    '@/context/RentalContext': { useRental: () => ({ currentUser: { id: 'tenant', role: 'tenant', fullName: 'Nguyễn An' },
      rooms: [], invoices: [], contracts: [] }) },
    './FeatureAccess': { useBackendFeatures: () => ({ campaigns: true, referralPrograms: true, residentAdvertisementContacts: true }) },
    '@/lib/backend': { request: async path => {
      calls.push(path);
      if (path.endsWith('listing-campaigns?propertyAds=1')) return [
        { listing: listing('1'), campaign: { id: 'promo', kind: 'PROMOTION', title: 'Ưu đãi thực', endsAt, originalRent: '100', firstMonthRent: '80' } },
        ad,
        { listing: listing('2'), campaign: { id: 'expired', kind: 'ADVERTISEMENT', title: 'Quảng cáo đã hết', endsAt: expired, firstMonthRent: null } },
      ];
      if (path.endsWith('/me/property-campaigns')) return [ad];
      return [listing('1'), listing('2')];
    } },
  }, { push: route => pushed.push(route), share: data => shared.push(data), appState });
  t.after(async () => { ui.focus(false); await ui.settle(); });
  await ui.settle();
  assert.match(ui.text(), /Ưu đãi thực/);
  assert.match(ui.text(), /Quảng cáo khu trọ/);
  assert.match(ui.text(), /kỳ đầu/);
  assert.doesNotMatch(ui.text(), /Quảng cáo đã hết|Hoa hồng giới thiệu/);
  ui.nodes().find(node => node.props?.accessibilityLabel === 'Xem quảng cáo Quảng cáo khu trọ').props.onPress();
  assert.deepEqual(pushed, [{ pathname: '/advertisement/[id]', params: { id: 'ad', resident: '1' } }]);
  assert.ok(ui.nodes().some(node => node.props?.title === 'Chương trình từ chủ trọ của bạn'));
  ui.button('Chia sẻ cho bạn bè').onPress();
  await ui.settle();
  assert.equal(shared.length, 1);
  assert.match(shared[0].message, /Quảng cáo khu trọ.*Địa chỉ công khai/s);
  assert.doesNotMatch(shared[0].message, /Nguyễn An|hoa hồng|referral/i);
  assert.equal(calls.filter(path => path.includes('/me/referral-programs')).length, 0);
  assert.deepEqual(ui.nodes().filter(node => node.type === 'MarketplaceRoomCard').map(node => node.props.listing.id), ['1', '2']);
  const carousel = ui.nodes().find(node => node.type === 'ScrollView' && node.props.snapToInterval).props;
  const positions = [];
  carousel.ref.current = { scrollTo: options => positions.push(options.x) };
  t.mock.timers.tick(2000);
  carousel.onTouchStart();
  t.mock.timers.tick(4000);
  assert.deepEqual(positions, [carousel.snapToInterval]);
  carousel.onTouchEnd();
  t.mock.timers.tick(2000);
  assert.deepEqual(positions, [carousel.snapToInterval, 0]);
  onAppState('background');
  t.mock.timers.tick(4000);
  assert.equal(positions.length, 2);
  onAppState('active');
  t.mock.timers.tick(2000);
  assert.equal(positions.length, 3);
  ui.focus(false);
  await ui.settle();
  t.mock.timers.tick(4000);
  assert.equal(positions.length, 3);
});

test('network failure offers retry and only shows empty after a successful response', async () => {
  let online = false;
  const ui = rentalSummary(async () => {
    if (!online) throw new Error('Không thể kết nối máy chủ. Vui lòng kiểm tra mạng.');
    return [];
  });
  await ui.settle();
  assert.match(ui.text(), /Không thể kết nối máy chủ/);
  assert.doesNotMatch(ui.text(), /Bạn chưa có phòng đang thuê/);
  online = true;
  ui.button('Thử lại').onPress();
  await ui.settle();
  assert.match(ui.text(), /Bạn chưa có phòng đang thuê/);
  assert.equal(ui.button('Thử lại'), undefined);
});

test('expired session removes previously displayed private rental data', async () => {
  let expired = false;
  const ui = rentalSummary(async (path, BackendError) => {
    if (expired && path.endsWith('/invitations')) throw new BackendError(401, 'Unauthorized');
    return path.endsWith('/invitations') ? [] : [currentStay];
  });
  await ui.settle();
  assert.match(ui.text(), /QA-101/);
  ui.focus(false);
  await ui.settle();
  expired = true;
  ui.focus(true);
  await ui.settle();
  assert.match(ui.text(), /Phiên đăng nhập đã hết hạn/);
  assert.doesNotMatch(ui.text(), /QA-101|Bạn chưa có phòng đang thuê/);
});

test('Marketplace double tap follows the next cursor once and duplicate IDs keep their positions', async () => {
  const calls = [];
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: async path => {
      calls.push(path);
      const data = calls.length === 1 ? ['1', '1'] : ['1', '2', '2'];
      return { data: data.map(listing), pagination: { nextCursor: calls.length === 1 ? 'next-token' : null } };
    },
  } });
  await ui.settle();
  const more = ui.button('Xem thêm');
  assert.ok(more);
  more.onPress(); more.onPress();
  const tree = await ui.settle();
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0], 'http://test.invalid').searchParams.get('cursor'), '');
  assert.equal(new URL(calls[1], 'http://test.invalid').searchParams.get('cursor'), 'next-token');
  assert.deepEqual(tree.props.data.map(item => item.id), ['1', '2']);
  assert.equal(ui.button('Xem thêm'), undefined);
});

test('Marketplace reports request error, retries and displays empty state', async () => {
  let calls = 0;
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: async () => { if (++calls === 1) throw new Error('Network unavailable'); return { data: [], pagination: { hasMore: false } }; },
  } });
  const initial = ui.render();
  assert.equal(initial.props.ListFooterComponent.type, 'Spinner');
  await ui.settle();
  assert.match(ui.text(), /Network unavailable/);
  ui.button('Thử lại').onPress();
  await ui.settle();
  assert.match(ui.text(), /Chưa có tin phù hợp/);
  assert.equal(ui.button('Xem thêm'), undefined);
});

test('public landlord directory details distinguish an empty portfolio from filtered results', async () => {
  const dependencies = { '@/lib/backend': { requestPage: async () => ({ data: [] }) } };
  const empty = mount('components/MarketplaceExplore.tsx', dependencies, { landlordId: 'qa-owner' });
  await empty.settle();
  assert.match(empty.text(), /Chủ trọ hiện chưa có phòng cho thuê\./);

  const filtered = mount('components/MarketplaceExplore.tsx', dependencies, { landlordId: 'qa-owner', initialQuery: 'ban công' });
  await filtered.settle();
  assert.match(filtered.text(), /Chưa có tin phù hợp/);
});

test('Marketplace encodes filters and resets pagination', async () => {
  const calls = [];
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: async path => {
      calls.push(path);
      return { data: [listing(String(calls.length))], pagination: { nextCursor: calls.length === 1 ? 'next-token' : null } };
    },
  } });
  await ui.settle();
  ui.button('Xem thêm').onPress();
  await ui.settle();
  ui.button('Bộ lọc').onPress();
  await ui.settle();
  const set = (label, value) => ui.nodes().find(n => n.props?.accessibilityLabel === label).props.onChangeText(value);
  set('Tìm phòng theo từ khóa hoặc khu vực', 'Phòng & sân'); set('Khu vực', 'Bắc Ninh');
  set('Giá thấp nhất', '100'); set('Giá cao nhất', '500'); set('Tiện ích', 'WiFi');
  set('Diện tích từ', '25'); set('Diện tích đến', '35');
  set('Sức chứa tối thiểu', '03');
  ui.button('Giá giảm').onPress(); await ui.settle();
  ui.button('Áp dụng bộ lọc').onPress(); await ui.settle();
  const q = new URL(calls.at(-1), 'http://test.invalid').searchParams;
  for (const [key, value] of Object.entries({ cursor: '', q: 'Phòng & sân', location: 'Bắc Ninh', minPrice: '100', maxPrice: '500', minArea: '25', maxArea: '35', minOccupants: '3', amenity: 'WiFi', sort: 'price_desc' })) assert.equal(q.get(key), value);
});

test('Marketplace validates capacity before searching', async () => {
  let calls = 0;
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: async () => { calls++; return { data: [], pagination: { hasMore: false } }; },
  } });
  await ui.settle();
  ui.button('Bộ lọc').onPress();
  await ui.settle();
  ui.nodes().find(n => n.props?.accessibilityLabel === 'Sức chứa tối thiểu').props.onChangeText('101');
  await ui.settle();
  ui.button('Áp dụng bộ lọc').onPress();
  await ui.settle();
  assert.equal(calls, 1);
  assert.match(ui.text(), /Sức chứa phải từ 1 đến 100/);
});

test('Marketplace retries a failed cursor without skipping results and refresh restarts the search', async () => {
  const cursors = [];
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': {
    requestPage: async path => {
      const cursor = new URL(path, 'http://test.invalid').searchParams.get('cursor');
      cursors.push(cursor);
      if (cursors.length === 2) throw new Error('Offline');
      return { data: [listing(cursor ? '2' : '1')], pagination: { nextCursor: cursor ? null : 'next-token' } };
    },
  } });
  await ui.settle();
  ui.button('Xem thêm').onPress();
  assert.deepEqual((await ui.settle()).props.data.map(row => row.id), ['1']);
  assert.match(ui.text(), /Offline/);
  ui.button('Thử lại').onPress();
  const afterRetry = await ui.settle();
  assert.deepEqual(afterRetry.props.data.map(row => row.id), ['1', '2']);
  afterRetry.props.onRefresh();
  assert.deepEqual((await ui.settle()).props.data.map(row => row.id), ['1']);
  assert.deepEqual(cursors, ['', 'next-token', 'next-token', '']);
});

test('public listing detail retries network errors and rechecks visibility when revisited', async () => {
  let calls = 0;
  const data = { ...listing('listing-id'), images: ['/api/media/room.jpg'], description: 'Mô tả QA',
    room: { maxOccupants: 3, property: { name: 'Khu trọ QA', owner: { id: 'owner',
      landlordProfile: { displayName: 'Chủ trọ QA', bio: 'Giới thiệu công khai' } } } } };
  const ui = mount('src/app/listing/[id].tsx', { '@/lib/backend': {
    roomImageSource: uri => ({ uri }),
    request: async path => {
      assert.equal(path, '/v1/public/listings/listing-id');
      if (++calls === 1) throw new Error('Không thể kết nối máy chủ.');
      if (calls === 2) return data;
      throw new Error('Không tìm thấy tin đăng.');
    },
  } }, { routeParams: { id: 'listing-id' } });
  await ui.settle();
  assert.ok(ui.nodes().some(n => n.props?.accessibilityRole === 'alert'));
  assert.match(ui.text(), /Không thể kết nối/);
  ui.button('Thử lại').onPress();
  await ui.settle();
  assert.match(ui.text(), /Khu trọ QA/);
  assert.match(ui.text(), /Sức chứa tối đa 3 người/);
  assert.ok(ui.nodes().some(n => n.type === 'StackScreen' && n.props.options.title === 'Chi tiết phòng trọ'));
  assert.ok(ui.nodes().some(n => n.type === 'Image' && n.props.source.uri === data.images[0] &&
    n.props.accessibilityLabel === 'Ảnh 1 của Room listing-id'));
  ui.focus(false);
  await ui.settle();
  ui.focus(true);
  await ui.settle();
  assert.equal(calls, 3);
  assert.match(ui.text(), /Không tìm thấy tin đăng/);
  assert.doesNotMatch(ui.text(), /Mô tả QA/);
  assert.equal(ui.nodes().some(n => n.type === 'Image'), false);
});

test('invalid filters do not remove retry after a network failure', async () => {
  const ui = mount('components/MarketplaceExplore.tsx', { '@/lib/backend': { requestPage: async () => { throw new Error('Offline'); } } });
  await ui.settle();
  ui.button('Bộ lọc').onPress();
  await ui.settle();
  ui.nodes().find(n => n.props?.accessibilityLabel === 'Giá thấp nhất').props.onChangeText('invalid');
  await ui.settle(); ui.button('Áp dụng bộ lọc').onPress(); await ui.settle();
  assert.ok(ui.button('Thử lại'));
});

test('landlord listings distinguishes loading from a loaded empty list', async () => {
  let finish;
  const rows = new Promise(resolve => { finish = resolve; });
  const ui = mount('src/app/landlord-listings.tsx', { '@/lib/backend': { request: async path => path.includes('/listings') ? rows : { status: 'APPROVED' } } });
  ui.render();
  assert.match(ui.text(), /Đang tải tin đăng/);
  finish([]); await ui.settle();
  assert.match(ui.text(), /Chưa có tin đăng/);
  assert.equal(ui.button('Tạo tin mới').disabled, false);
});

test('landlord listings shows network failure and clears it after retry', async () => {
  let fail = true;
  const ui = mount('src/app/landlord-listings.tsx', { '@/lib/backend': { request: async path => {
    if (fail) throw new Error('Listing load failed');
    return path.includes('/listings') ? [] : { status: 'APPROVED' };
  } } });
  await ui.settle();
  assert.match(ui.text(), /Listing load failed/);
  assert.doesNotMatch(ui.text(), /Chưa có tin đăng/);
  fail = false; ui.button('Tải lại').onPress(); await ui.settle();
  assert.doesNotMatch(ui.text(), /Listing load failed/);
  assert.match(ui.text(), /Chưa có tin đăng/);
});

test('landlord pagination cannot skip a page on a double tap', async () => {
  const pages = [];
  const ui = mount('src/app/landlord-listings.tsx', { '@/lib/backend': { request: async path => {
    if (!path.includes('/listings')) return { status: 'APPROVED' };
    const page = new URL(path, 'http://test.invalid').searchParams.get('page'); pages.push(page);
    return Array.from({ length: 20 }, (_, i) => listing(page + '-' + i));
  } } });
  await ui.settle();
  const next = ui.button('Trang sau'); next.onPress(); next.onPress();
  await ui.settle();
  assert.deepEqual(pages, ['1', '2']);
});

test('room form retains input after an API error and confirms the saved room before opening it once', async () => {
  const calls = [], routes = [], feedback = [], events = [];
  const store = {
    ready: true, currentUser: { role: 'host' }, userRole: 'host', rooms: [],
    properties: [{ id: 'property', name: 'Khu A' }, { id: 'other-property', name: 'Khu B' }],
    async addRoom(input) {
      calls.push(input);
      if (calls.length === 1) throw new Error('Tên hoặc mã phòng đã có trong khu trọ này.');
      return 'new-room';
    },
  };
  const ui = mount('src/app/room/new.tsx', {
    'react-native': { ScrollView: 'ScrollView', View: 'View', KeyboardAvoidingView: 'Keyboard', Pressable: 'Pressable',
      Platform: { OS: 'web' }, StyleSheet: { create: value => value } },
    'expo-router': { Stack: { Screen: 'StackScreen' }, useLocalSearchParams: () => ({}),
      router: { replace: route => { events.push('navigate'); routes.push(route); } } },
    '@/context/RentalContext': { useRental: () => store },
    '@/components/Themed': { Text: 'Text', TextInput: 'Input', useThemeColor: () => '#fff' },
    '@/components/ui': { FieldLabel: 'Label', PrimaryButton: 'Button' },
    '@/components/ImageGalleryEditor': { ImageGalleryEditor: 'Gallery' },
    '@/lib/backend': { backendUrl: 'http://test.invalid/api' },
    '@/lib/action-feedback': { showActionFeedback: (...notice) => feedback.push(notice) },
    '@/hooks/useUnsavedChanges': { useUnsavedChanges: () => ({ markSaved: () => events.push('saved') }) },
  });
  await ui.settle();
  ui.button('Khu B').onPress();
  const codeInput = () => ui.nodes().find(node => node.props?.placeholder === 'P203').props;
  codeInput().onChangeText('A-01');
  await ui.settle();
  ui.button('Lưu phòng').onPress();
  await ui.settle();
  assert.match(ui.text(), /Tên hoặc mã phòng đã có/);
  assert.equal(codeInput().value, 'A-01');
  assert.equal(routes.length, 0);
  assert.deepEqual(feedback, []);
  const save = ui.button('Lưu phòng');
  save.onPress(); save.onPress();
  await ui.settle();
  assert.deepEqual(calls.map(input => input.propertyId), ['other-property', 'other-property']);
  assert.deepEqual(routes, [{ pathname: '/room/[id]', params: { id: 'new-room' } }]);
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0][0], 'Đã thêm phòng');
  assert.equal(feedback[0][2], 'new-room');
  assert.deepEqual(events, ['saved', 'navigate']);
});

test('submitting a draft twice sends one request and shows the saved status if reloading fails', async () => {
  const draft = { ...listing('draft'), status: 'DRAFT', version: 1 };
  const writes = [];
  const ui = mount('src/app/landlord-listings.tsx', {
    '@/lib/backend': { request: async (path, method, body) => {
      if (method === 'POST') {
        writes.push({ path, body });
        return { ...draft, status: 'PENDING_REVIEW', version: 2 };
      }
      if (path.endsWith('/landlord-profile')) return { status: 'APPROVED' };
      if (writes.length) throw new Error('Request failed');
      return [draft];
    } },
  });
  await ui.settle();
  const submit = ui.button('Gửi duyệt');
  submit.onPress(); submit.onPress();
  await ui.settle();
  assert.deepEqual(writes, [{ path: '/v1/landlord/listings/draft/submit', body: { version: 1 } }]);
  assert.match(ui.text(), /Chờ duyệt/);
  assert.doesNotMatch(ui.text(), /PENDING_REVIEW/);
  assert.match(ui.text(), /Đã lưu thay đổi/);
  assert.equal(ui.button('Gửi duyệt'), undefined);
});

test('a property save with a lost response reconciles before a second write and keeps the entered fields', async () => {
  class WriteOutcomeUnknownError extends Error {}
  const writes = [];
  let checked = 0, refreshed = 0;
  const ui = mount('src/app/properties.tsx', {
    '@/components/Themed': { Text: 'Text', TextInput: 'Input', useThemeColor: () => '#fff' },
    '@/components/ui': { Card: 'Card', FieldLabel: 'Label', PrimaryButton: 'Button' },
    '@/context/RentalContext': { useRental: () => ({
      currentUser: { role: 'host' }, ready: true, properties: [], rooms: [],
      saveProperty: async body => { writes.push(body); throw new WriteOutcomeUnknownError('Kiểm tra kết quả trước khi gửi lại.'); },
      refresh: async () => { refreshed++; },
    }) },
    '@/lib/backend': { WriteOutcomeUnknownError, list: async () => {
      if (!checked++) throw new Error('Mất mạng khi kiểm tra.');
      return [{ id: 'saved-property', ...writes[0] }];
    } },
  });
  await ui.settle();
  const field = label => ui.nodes().find(node => node.props?.accessibilityLabel === label).props;
  field('Tên khu trọ').onChangeText('Khu QA');
  field('Địa chỉ khu trọ').onChangeText('Địa chỉ QA hợp lệ');
  await ui.settle();
  const save = ui.button('Thêm khu trọ').onPress;
  save(); save();
  await ui.settle();
  assert.equal(writes.length, 1);
  assert.equal(field('Tên khu trọ').value, 'Khu QA');
  assert.equal(ui.button('Thêm khu trọ'), undefined);
  ui.button('Kiểm tra kết quả lưu').onPress();
  await ui.settle();
  assert.match(ui.text(), /Mất mạng khi kiểm tra/);
  assert.equal(field('Tên khu trọ').value, 'Khu QA');
  ui.button('Kiểm tra kết quả lưu').onPress();
  await ui.settle();
  assert.match(ui.text(), /Khu trọ đã được thêm/);
  assert.equal(refreshed, 1);
  assert.equal(writes.length, 1);
});

test('campaign draft checks the committed result after a lost response while submission keeps its version and feedback', async () => {
  class WriteOutcomeUnknownError extends Error {}
  const writes = [];
  let row;
  const ui = mount('src/app/landlord-campaigns.tsx', {
    '@/components/ui': { Card: 'Card', FieldLabel: 'Label', PrimaryButton: 'Button' },
    '@/context/RentalContext': { useRental: () => ({
      currentUser: { id: 'host' }, properties: [{ id: 'property', name: 'Khu A' }], rooms: [],
    }) },
    '@/lib/backend': {
      BackendError: Error, WriteOutcomeUnknownError, list: async () => row ? [row] : [],
      request: async (path, method, body) => {
        writes.push({ path, method, body });
        if (path.endsWith('/submit')) { row = { ...row, status: 'PENDING_REVIEW', effectiveStatus: 'PENDING_REVIEW' }; return row; }
        row = { ...body, id: 'draft', version: 2, status: 'DRAFT', effectiveStatus: 'DRAFT' };
        throw new WriteOutcomeUnknownError('Mất kết nối. Kiểm tra trước khi gửi lại.');
      },
    },
  });
  await ui.settle();
  ui.button('Tạo chương trình').onPress();
  await ui.settle();
  const field = label => ui.nodes().find(node => node.props?.accessibilityLabel === label).props;
  field('Tên chương trình').onChangeText('Quảng cáo QA');
  field('Mô tả chương trình').onChangeText('Nội dung quảng cáo QA');
  field('Bắt đầu').onChangeText('2090-01-02 08:00');
  field('Kết thúc').onChangeText('2090-01-03 08:00');
  await ui.settle();
  const save = ui.button('Lưu bản nháp').onPress;
  save(); save();
  await ui.settle();
  assert.equal(writes.length, 1);
  assert.equal(field('Tên chương trình').value, 'Quảng cáo QA');
  assert.match(ui.text(), /Hãy kiểm tra kết quả trước khi gửi lại/);
  ui.button('Kiểm tra kết quả lưu').onPress();
  await ui.settle();
  assert.match(ui.text(), /Chương trình đã được lưu/);
  const submit = ui.button('Gửi kiểm duyệt').onPress;
  submit(); submit();
  await ui.settle();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].body, { version: 2 });
  assert.match(ui.text(), /Đã gửi chương trình để Admin kiểm duyệt/);
});

test('campaign save validates end time and confirms a single atomically submitted request', async () => {
  const writes = [];
  let saved;
  let access = false;
  class BackendError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }
  const ui = mount('src/app/landlord-campaigns.tsx', {
    '@/components/FeatureAccess': { useBackendFeatures: () => ({ campaignSaveForReview: true, requestReplay: true }) },
    '@/components/ui': { Card: 'Card', FieldLabel: 'Label', PrimaryButton: 'Button' },
    '@/context/RentalContext': { useRental: () => ({ currentUser: { id: 'host' }, properties: [{ id: 'property', name: 'Khu A' }], rooms: [] }) },
    '@/hooks/useRequestReplay': { useRequestReplay: () => ({ submit: async (send, confirmedRejection) => {
      try { return await send('my-key'); }
      catch (error) { assert.ok(confirmedRejection(error)); throw error; }
    } }) },
    '@/lib/backend': {
      BackendError, WriteOutcomeUnknownError: class extends Error {},
      list: async path => path.endsWith('/campaigns') && saved ? [saved] : [],
      requestWithReplayKey: async (path, body, key) => {
        writes.push({ path, body, key });
        if (!access) throw new BackendError('Không tìm thấy khu trọ của bạn.', 404);
        saved = { ...body, id: 'program', version: 2, effectiveStatus: 'PENDING_REVIEW' };
        return saved;
      },
    },
  });
  await ui.settle();
  ui.button('Tạo chương trình').onPress();
  await ui.settle();
  for (const [label, value] of [['Tên chương trình', 'Quảng cáo QA'], ['Mô tả chương trình', 'Nội dung QA']]) {
    ui.nodes().find(node => node.props?.accessibilityLabel === label).props.onChangeText(value);
  }
  const picker = label => ui.nodes().find(node => node.type === 'CampaignDateTime' && node.props.label === label).props;
  picker('Bắt đầu chương trình').onChange('2090-01-03 08:00');
  picker('Kết thúc chương trình').onChange('2090-01-02 08:00');
  await ui.settle();
  ui.button('Lưu thông tin').onPress();
  await ui.settle();
  assert.match(picker('Kết thúc chương trình').error, /sau thời gian bắt đầu/);
  assert.equal(writes.length, 0);
  picker('Kết thúc chương trình').onChange('2090-01-04 09:15');
  await ui.settle();
  const save = ui.button('Lưu thông tin').onPress;
  save(); save();
  await ui.settle();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, '/v1/landlord/campaigns/save-for-review/replay');
  assert.equal(writes[0].body.endsAt, '2090-01-04T02:15:00.000Z');
  assert.match(ui.text(), /Lưu không thành công\. Không tìm thấy khu trọ của bạn\./);
  assert.equal(ui.button('Kiểm tra kết quả lưu'), undefined);
  access = true;
  ui.button('Lưu thông tin').onPress();
  await ui.settle();
  assert.equal(writes.length, 2);
  assert.match(ui.text(), /Lưu thành công\. Vui lòng chờ Admin kiểm duyệt\./);
  ui.button('Xác nhận').onPress();
  await ui.settle();
  assert.match(ui.text(), /Chờ kiểm duyệt/);
});

test('campaign preview can target rooms before publishing and only annotates eligible listings', async () => {
  const writes = [];
  const ui = mount('src/app/landlord-campaigns.tsx', {
    '@/context/RentalContext': { useRental: () => ({
      currentUser: { id: 'host', role: 'host' }, properties: [{ id: 'property', name: 'Khu A' }],
      rooms: [
        { id: 'eligible', propertyId: 'property', code: '101', status: 'vacant' },
        { id: 'expired', propertyId: 'property', code: '102', status: 'vacant' },
        { id: 'occupied', propertyId: 'property', code: '103', status: 'occupied' },
      ],
    }) },
    '@/lib/backend': {
      backendUrl: 'qa', list: async (path) => path.includes('/listings') ? [
        { roomId: 'eligible', title: 'Tin A', status: 'PUBLISHED', images: [] },
        { roomId: 'expired', title: 'Tin cũ', status: 'PUBLISHED', expiresAt: '2020-01-01' },
        { roomId: 'occupied', title: 'Đã thuê', status: 'PUBLISHED' },
      ] : [],
      request: async (...args) => { writes.push(args); },
    },
  });
  await ui.settle();
  ui.button('Tạo chương trình').onPress();
  await ui.settle();
  ui.button('Khuyến mãi kỳ đầu').onPress();
  await ui.settle();
  ui.button('Phòng 101 · Tin A').onPress();
  assert.ok(ui.button('Phòng 102'));
  assert.ok(ui.button('Phòng 103'));
  assert.equal(ui.button('Phòng 102 · Tin cũ'), undefined);
  assert.equal(ui.button('Phòng 103 · Đã thuê'), undefined);
  const field = label => ui.nodes().find(node => node.props?.accessibilityLabel === label).props;
  field('Tên chương trình').onChangeText('Ở gần trường');
  field('Mô tả chương trình').onChangeText('Nội dung QA');
  await ui.settle();
  ui.button('Xem trước quảng cáo').onPress();
  await ui.settle();
  assert.match(ui.text(), /Bản xem trước.*Ở gần trường.*Nội dung QA/);
  assert.match(ui.text(), /Mức giảm chỉ áp dụng cho kỳ tiền thuê đầu tiên/);
  assert.equal(writes.length, 0);
});

test('promotion form previews twelve periods and refuses a thirteenth before save', async () => {
  const writes = [];
  const ui = mount('src/app/landlord-campaigns.tsx', {
    '@/components/FeatureAccess': { useBackendFeatures: () => ({ promotionEngine: true, campaignSaveForReview: true, requestReplay: true }) },
    '@/components/ui': { Card: 'Card', FieldLabel: 'Label', PrimaryButton: 'Button' },
    '@/context/RentalContext': { useRental: () => ({ currentUser: { id: 'host' },
      properties: [{ id: 'property', name: 'Khu QA' }],
      rooms: [{ id: 'room', propertyId: 'property', code: 'P101', status: 'vacant', price: 2000000 }] }) },
    '@/hooks/useRequestReplay': { useRequestReplay: () => ({ submit: send => send('qa-key') }) },
    '@/lib/backend': {
      BackendError: class extends Error {}, WriteOutcomeUnknownError: class extends Error {}, list: async () => [],
      requestWithReplayKey: async (_path, body) => {
        writes.push(body);
        return { ...body, id: 'program', version: 2, effectiveStatus: 'PENDING_REVIEW' };
      },
    },
  });
  await ui.settle();
  ui.button('Tạo chương trình').onPress();
  await ui.settle();
  ui.button('Khuyến mãi tiền thuê').onPress();
  await ui.settle();
  const field = label => ui.nodes().find(node => node.props?.accessibilityLabel === label).props;
  assert.equal(field('Số kỳ thuê liên tiếp được giảm').value, '1');
  field('Tên chương trình').onChangeText('Khuyến mãi QA');
  field('Mô tả chương trình').onChangeText('Giảm giá cho người thuê mới');
  ui.nodes().find(node => node.type === 'CampaignDateTime' && node.props.label === 'Kết thúc chương trình')
    .props.onChange('2090-01-04 09:15');
  field('Phần trăm giảm').onChangeText('50');
  field('Số kỳ thuê liên tiếp được giảm').onChangeText('13');
  await ui.settle();
  ui.button('Lưu thông tin').onPress();
  await ui.settle();
  assert.match(ui.text(), /Nhập từ 1 đến 12 kỳ thuê/);
  assert.equal(writes.length, 0);
  field('Số kỳ thuê liên tiếp được giảm').onChangeText('12');
  await ui.settle();
  assert.match(ui.text(), /còn 1000000 mỗi kỳ.*12000000 trong 12 kỳ/);
  ui.button('Lưu thông tin').onPress();
  await ui.settle();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].discountPeriods, 12);
});

test('Admin review includes room capacity and all 20 submitted images, and preserves decision version', () => {
  const ui = mount('admin-web/src/App.tsx');
  const images = Array.from({ length: 20 }, (_, i) => '/api/media/image-' + i + '.jpg');
  const actions = [];
  const tree = ui.exports.reviewRow('listings', { ...listing('listing-id'), images, room: { maxOccupants: 3 },
    status: 'PENDING_REVIEW', version: 4 }, 0, (...args) => actions.push(args));
  const nodes = ui.nodes(tree);
  assert.deepEqual(nodes.filter(n => n.props?.uri).map(n => n.props.uri), images);
  assert.ok(nodes.some(n => n.type === 'span' && n.props.children?.includes?.('3 người')));
  const approve = nodes.find(n => n.type === 'button' && n.props.children === 'Duyệt và đăng');
  approve.props.onClick();
  assert.equal(actions[0][1], '/v1/admin/listings/listing-id/decision');
  assert.deepEqual(actions[0][3], { status: 'PUBLISHED', version: 4 });
});

test('tenant promotion inquiry submits exactly one refreshed quote', async () => {
  const requests = [];
  const offer = { id: 'offer', approvedVersion: 7, kind: 'PROMOTION', title: 'Giảm kỳ đầu',
    firstMonthRent: '1500000', originalRent: '2000000', discountAmount: '500000', discountPeriods: 3, estimatedSavings: '1500000' };
  const user = { role: 'tenant', fullName: 'Người thuê', phone: '0901234567' };
  const ui = mount('src/app/inquiry-request.tsx', {
    'react-native': { ScrollView: 'ScrollView', Alert: { alert() {} }, StyleSheet: { create: value => value } },
    '@/components/Themed': { Text: 'Text', TextInput: 'Input', useThemeColor() {} },
    '@/components/ui': { Card: 'Card', FieldLabel: 'Text', PrimaryButton: 'Button' },
    '@/components/FeatureAccess': { useBackendFeatures: () => ({ promotionEngine: true }) },
    '@/context/RentalContext': { useRental: () => ({ currentUser: user }) },
    '@/lib/backend': { request: async (path, method, body) => {
      if (!method) {
        assert.equal(path, '/v1/listings/listing/promotion-quote');
        return { roomId: 'room', promotion: offer };
      }
      requests.push({ path, method, body });
    } },
  }, { routeParams: { campaignId: 'offer', roomId: 'room', listingId: 'listing' } });
  ui.render();
  await ui.settle();
  assert.match(ui.text(), /Giảm 500000/);
  assert.match(ui.text(), /3 kỳ đầu/);
  const send = ui.button('Gửi yêu cầu cho chủ trọ').onPress;
  send(); send();
  await ui.settle();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/inquiries');
  assert.match(ui.text(), /Đã gửi yêu cầu thuê/);
  assert.equal(ui.button('Gửi yêu cầu cho chủ trọ'), undefined);
  assert.equal(requests[0].body.promotionConfirmed, true);
  assert.deepEqual(requests[0].body.promotion, { campaignId: 'offer', approvedVersion: 7, originalRent: '2000000',
    discountAmount: '500000', discountPeriods: 3 });
});

test('the referral clock updates at expiry and catches up on screen focus', async t => {
  const start = Date.parse('2026-11-23T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const ui = mount('components/ReferralHub.tsx', {
    'react-native': { StyleSheet: { create: value => value } },
    '@/lib/backend': {},
  }, { expirations: [new Date(start + 1000).toISOString(), new Date(start + 2000).toISOString()] });

  assert.equal(await ui.settle(), start);
  t.mock.timers.tick(1000);
  assert.equal(await ui.settle(), start + 1000);
  ui.focus(false);
  await ui.settle();
  t.mock.timers.tick(1000);
  assert.equal(await ui.settle(), start + 1000);
  ui.focus(true);
  await ui.settle();
  t.mock.timers.tick(0);
  assert.equal(await ui.settle(), start + 2000);
});

test('Admin campaign row uses the current version and requires a reason to reject', () => {
  const ui = mount('admin-web/src/App.tsx');
  const calls = [];
  const row = ui.exports.reviewRow('campaigns', { id: 'campaign', version: 4, status: 'PENDING_REVIEW', kind: 'PROMOTION',
    title: 'Ưu đãi', discountType: 'PERCENT', discountValue: '10', conditions: 'Chỉ kỳ đầu' }, 0, (...args) => calls.push(args));
  const reject = ui.nodes(row).find(node => node.type === 'button' && node.props.children === 'Từ chối');
  reject.props.onClick();
  assert.deepEqual(calls[0].slice(1), ['/v1/admin/campaigns/campaign/decision', 'POST', { status: 'REJECTED', version: 4 }, 'reason']);
  assert.ok(ui.nodes(row).some(node => node.props.campaign === true && node.props.listingId === 'campaign'));
});

test('Admin referral review keeps rejection available while approval is paused', () => {
  const ui = mount('admin-web/src/App.tsx');
  const program = { id: 'program', version: 2, status: 'PENDING_REVIEW', title: 'Giới thiệu' };
  const row = (enabled) => ui.nodes(ui.exports.reviewRow('referral-programs', program, 0, () => {}, enabled));
  const hasButton = (nodes, text) => nodes.some(node => node.type === 'button' && node.props.children === text);
  assert.equal(hasButton(row(false), 'Phê duyệt'), false);
  assert.equal(hasButton(row(false), 'Từ chối'), true);
  assert.ok(row(false).some(node => node.props.children === 'Đang tạm dừng phê duyệt chương trình mới.'));
  assert.equal(hasButton(row(true), 'Phê duyệt'), true);
});

test('Admin 409 closes the stale dialog, refreshes the queue and displays the latest status without repeating POST', async () => {
  class AdminApiError extends Error {
    status = 409;
  }
  const pending = { ...listing('listing-id'), status: 'PENDING_REVIEW', version: 1 };
  const latest = { ...pending, status: 'REJECTED', version: 2 };
  const calls = [];
  let handled = false;
  const session = { id: 'admin', fullName: 'QA Admin', role: 'admin' };
  const clock = {
    setTimeout(fn) {
      const timer = { active: true };
      queueMicrotask(() => { if (timer.active) fn(); });
      return timer;
    },
    clearTimeout(timer) { timer.active = false; },
  };
  const ui = mount('admin-web/src/App.tsx', {
    './api': {
      AdminApiError,
      currentToken: () => 'admin-token',
      api: async (path, method = 'GET', body) => {
        calls.push({ path, method, body });
        if (path === '/auth/me') return session;
        if (path.endsWith('/dashboard')) return { pendingListings: 1 };
        if (path.endsWith('/decision')) {
          handled = true;
          throw new AdminApiError('Tin đã được xử lý.');
        }
        assert.equal(path, '/v1/admin/listings/listing-id');
        return latest;
      },
      apiPage: async (path) => {
        calls.push({ path, method: 'GET' });
        return { data: handled ? [] : [pending] };
      },
    },
  }, {}, clock);
  await ui.settle();
  const pendingButton = ui.nodes().find(n => n.type === 'button' && n.props.className === 'task-row'
    && ui.nodes(n).some(child => child.type === 'strong' && child.props.children === 'Tin đăng chờ duyệt'));
  pendingButton.props.onClick();
  await ui.settle();
  ui.nodes().find(n => n.type === 'button' && n.props.children === 'Duyệt và đăng').props.onClick();
  await ui.settle();
  ui.nodes().find(n => n.type === 'textarea').props.onChange({ target: { value: 'Đủ thông tin' } });
  await ui.settle();
  const submit = ui.nodes().find(n => n.props?.role === 'dialog').props.onSubmit;
  submit({ preventDefault() {} }); submit({ preventDefault() {} });
  await ui.settle();
  const tree = ui.nodes();
  assert.equal(tree.some(n => n.props?.role === 'dialog'), false);
  assert.equal(tree.some(n => n.type === 'button' && n.props.children === 'Duyệt và đăng'), false);
  assert.ok(tree.some(n => n.props?.value === 'REJECTED'));
  assert.ok(tree.some(n => n.type === 'span' && n.props.children?.[0]?.includes?.('Quyết định chưa được lưu')));
  assert.equal(tree.some(n => n.props?.className === 'notice banner'), false);
  assert.deepEqual(calls.filter(call => call.method === 'POST'), [{
    path: '/v1/admin/listings/listing-id/decision', method: 'POST',
    body: { status: 'PUBLISHED', version: 1, reason: 'Đủ thông tin' },
  }]);
  assert.equal(calls.filter(call => call.path === '/v1/admin/listings?page=1&limit=20&status=PENDING_REVIEW').length, 2);
  assert.equal(calls.filter(call => call.path === '/v1/admin/listings/listing-id').length, 1);
});
