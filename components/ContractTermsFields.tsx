import { StyleSheet } from 'react-native';
import { Text, TextInput, useThemeColor } from '@/components/Themed';
import { FieldLabel } from '@/components/ui';
import { clauseLabels, type TermsDraft } from '@/lib/contract-terms';

export function ContractField({ label, value, onChangeText, maxLength = 2000, multiline = false, editable = true }: {
  label: string; value: string; onChangeText: (value: string) => void; maxLength?: number; multiline?: boolean; editable?: boolean;
}) {
  const border = useThemeColor({}, 'border');
  return <>
    <FieldLabel>{label}</FieldLabel>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} maxLength={maxLength}
      multiline={multiline} editable={editable} style={[styles.input, { borderColor: border }, multiline && styles.multiline]} />
  </>;
}

export function ContractTermsFields({ value, onChange, editable }: {
  value: TermsDraft; onChange: (value: TermsDraft) => void; editable: boolean;
}) {
  return <>
    <ContractField label="Địa chỉ chủ trọ" value={value.landlordAddress} maxLength={300}
      onChangeText={landlordAddress => onChange({ ...value, landlordAddress })} editable={editable} />
    <ContractField label="Địa chỉ người thuê" value={value.tenantAddress} maxLength={300}
      onChangeText={tenantAddress => onChange({ ...value, tenantAddress })} editable={editable} />
    <ContractField label="Tham chiếu hợp đồng đã ký ngoài ứng dụng" value={value.documentRef} maxLength={200}
      onChangeText={documentRef => onChange({ ...value, documentRef })} editable={editable} />
    {Object.entries(clauseLabels).map(([key, label]) => {
      const field = key as keyof typeof clauseLabels;
      return <ContractField key={field} label={label} value={value[field]} multiline editable={editable}
        onChangeText={text => onChange({ ...value, [field]: text })} />;
    })}
  </>;
}

export function ContractTermsPreview({ value }: { value: TermsDraft }) {
  return <>
    <Text>Địa chỉ chủ trọ · {value.landlordAddress}</Text>
    <Text>Địa chỉ người thuê · {value.tenantAddress}</Text>
    <Text>Tham chiếu văn bản · {value.documentRef}</Text>
    {Object.entries(clauseLabels).map(([key, label]) =>
      <Text key={key}>{label} · {value[key as keyof typeof clauseLabels] || 'Chưa ghi điều khoản riêng'}</Text>)}
  </>;
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 10, padding: 11, minHeight: 44 },
  multiline: { minHeight: 64, textAlignVertical: 'top' },
});
