import { useState } from 'react';
import { View } from 'react-native';
import { Text } from './Themed';
import { FieldLabel, PrimaryButton } from './ui';

const pad = (value: number) => String(value).padStart(2, '0');
const defaultTime = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

export function CampaignDateTime({ label, value, error, disabled, onChange }: {
  label: string; value: string; error?: string; disabled: boolean; onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(() => value || defaultTime());
  const [date, time] = selected.split(' ');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const selectDay = (d: number) => setSelected(`${year}-${pad(month)}-${pad(d)} ${time}`);
  const moveMonth = (step: number) => {
    const next = new Date(Date.UTC(year, month - 1 + step, 1));
    const max = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    setSelected(`${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(Math.min(max, day))} ${time}`);
  };
  return <View style={{ gap: 6 }}>
    <FieldLabel>{label}</FieldLabel>
    <PrimaryButton title={label + ' · ' + (value ? value.slice(0, 10).split('-').reverse().join('/') + ' ' + value.slice(11) : 'Chọn ngày và giờ')}
      tone="ghost" disabled={disabled} onPress={() => { setSelected(value || defaultTime()); setEditing(!editing); }} />
    {editing && !disabled && <>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
        <PrimaryButton title="Tháng trước" tone="ghost" onPress={() => moveMonth(-1)} />
        <Text>{pad(month)}/{year}</Text>
        <PrimaryButton title="Tháng sau" tone="ghost" onPress={() => moveMonth(1)} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {Array.from({ length: count }, (_, index) => index + 1).map(d => <PrimaryButton key={d}
          title={pad(d)} tone={d === day ? 'primary' : 'ghost'} onPress={() => selectDay(d)} />)}
      </View>
      <Text>Giờ Việt Nam · {time}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {([['Giờ', hour, 24], ['Phút', minute, 60]] as const).map(([unit, current, max]) =>
          [-1, 1].map(step => <PrimaryButton key={unit + step} title={unit + (step < 0 ? ' −' : ' +')} tone="ghost" onPress={() => {
            const next = (current + step + max) % max;
            setSelected(date + ' ' + pad(unit === 'Giờ' ? next : hour) + ':' + pad(unit === 'Phút' ? next : minute));
          }} />))}
      </View>
      <PrimaryButton title="Dùng thời gian này" onPress={() => { onChange(selected); setEditing(false); }} />
    </>}
    {!!error && <Text accessibilityRole="alert" style={{ color: '#A52626' }}>{error}</Text>}
  </View>;
}
