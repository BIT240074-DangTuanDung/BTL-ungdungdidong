const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// Run screen event handlers with controlled hooks and requests; this is not a device render.
function screen(register) {
  const slots = [];
  let cursor = 0;
  const alerts = [];
  const react = {
    useEffect() {},
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Alert: { alert: (...args) => alerts.push(args) }, Platform: { OS: 'ios' }, StyleSheet: { create: x => x } },
    'expo-router': { router: { replace() {} }, useLocalSearchParams: () => ({ role: 'host' }) },
    '@/lib/backend': { backendUrl: 'http://qa.invalid/api', BackendError: class extends Error {} },
    '@/lib/action-feedback': { actionAlert: (...args) => alerts.push(args) },
    '@/context/RentalContext': { useRental: () => ({ register }) },
    '@/hooks/useUnsavedChanges': { useUnsavedChanges: () => ({ markSaved() {} }) },
    '@/components/Themed': { Text: 'Text', TextInput: 'TextInput', useThemeColor: () => '#fff' },
    '@/components/ui': { PrimaryButton: 'Button', FieldLabel: 'Label' },
  };
  function load(file) {
    const module = { exports: {} };
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    new Function('require', 'module', 'exports', js)(name => {
      assert.ok(name in modules, `Unexpected import ${name}`);
      return modules[name];
    }, module, module.exports);
    return module.exports;
  }
  modules['@/hooks/useSaveAction'] = load('hooks/useSaveAction.ts');
  const Component = load('src/app/auth/register.tsx').default;
  function nodes(node) {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  function render() { cursor = 0; return nodes(Component()); }
  const initial = render();
  const values = ['qa_host', 'qa@example.test', 'HostPassword123!', 'QA Host', 'QA Street 12', '3', '0900000000'];
  const inputs = initial.filter(n => n.type === 'TextInput');
  assert.equal(inputs.length, values.length);
  inputs.forEach((input, index) => input.props.onChangeText(values[index]));
  return { alerts, button: () => render().find(n => n.type === 'Button' && /Đăng ký tài khoản|Đang đăng ký/.test(n.props.title)).props };
}

test('host registration submits once while pending and shows loading', async () => {
  let finish;
  let calls = 0;
  const ui = screen(input => {
    assert.equal(input.role, 'host');
    assert.equal(input.propertyAddress, 'QA Street 12');
    assert.equal(input.propertyRoomCount, 3);
    assert.equal(input.phone, '0900000000');
    calls++;
    return new Promise(resolve => { finish = resolve; });
  });
  const button = ui.button();
  const first = button.onPress();
  const second = button.onPress();
  assert.equal(calls, 1);
  assert.equal(ui.button().disabled, true);
  finish({ username: 'qa_host', emailVerificationSent: false });
  await Promise.all([first, second]);
  assert.equal(ui.button().disabled, false);
});

test('host registration success explains Admin approval', async () => {
  const ui = screen(async () => ({ username: 'qa_host', emailVerificationSent: false }));
  await ui.button().onPress();
  assert.match(ui.alerts.at(-1)[1], /chờ Admin phê duyệt/);
});

test('registration error allows retry without showing success', async () => {
  let calls = 0;
  const ui = screen(async () => { calls++; throw new Error('Không thể kết nối máy chủ.'); });
  await ui.button().onPress();
  assert.equal(ui.alerts.at(-1)[0], 'Đăng ký thất bại');
  assert.equal(ui.button().disabled, false);
  await ui.button().onPress();
  assert.equal(calls, 2);
});
