import { actionAlert } from '@/lib/action-feedback';
import { useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { referralFeedback, ReferralPageControls, useReferralPage, useReferralTime } from '@/components/ReferralHub';
import { useRental } from '@/context/RentalContext';
import { request } from '@/lib/backend';
import { campaignLocalTime } from '@/lib/campaigns';
import { formatVnd } from '@/lib/format';
import { formatReferralRate, programStatusLabels, referralStatusLabels, type PublicReferralProgram, type Referral, type ReferralCode } from '@/lib/referrals';

export default function TenantReferrals() {
  const enabled = useRental().currentUser?.role === 'tenant';
  const [section, setSection] = useState<'codes' | 'activity'>('codes');
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const programs = useReferralPage<PublicReferralProgram>('/v1/me/referral-programs', enabled && section === 'codes', revision);
  const codes = useReferralPage<ReferralCode>('/v1/me/referral-codes', enabled && section === 'codes', revision);
  const activity = useReferralPage<Referral>('/v1/me/referrals', enabled && section === 'activity', revision);
  const now = useReferralTime(section === 'codes' ? codes.items.map(code => code.program.endsAt) : []);
  if (!enabled) return <Text style={hub.page}>Vui lòng đăng nhập bằng tài khoản người thuê.</Text>;

  async function update(programId: string, codeId?: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (codeId) {
        await request('/v1/me/referral-codes/' + codeId + '/revoke', 'POST');
        setNotice('Đã thu hồi mã.');
      } else {
        const code = await request<Pick<ReferralCode, 'code'>>('/v1/me/referral-codes', 'POST', { programId });
        setNotice(code.code);
      }
      setRevision(value => value + 1);
    } catch (cause) {
      setError(referralFeedback(cause, 'Chưa cập nhật được mã giới thiệu. Vui lòng thử lại.'));
    } finally { lock.current = false; setBusy(false); }
  }

  return <ScrollView contentContainerStyle={hub.page}>
    <Text style={hub.title}>Giới thiệu người thuê</Text>
    <PrimaryButton title="Chương trình và mã của tôi" tone={section === 'codes' ? 'primary' : 'ghost'}
      onPress={() => setSection('codes')} />
    <PrimaryButton title="Lượt giới thiệu và hoa hồng" tone={section === 'activity' ? 'primary' : 'ghost'}
      onPress={() => setSection('activity')} />
    {!!notice && <Text selectable accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    {section === 'codes' ? <>
      <Text style={hub.section}>Chương trình bạn có thể tham gia</Text>
      {!programs.loading && programs.items.map(program => <Card key={program.id}>
        <Text style={hub.section}>{program.title}</Text>
        <Text>{formatReferralRate(program.rateType, program.rateValue)} · Đến {campaignLocalTime(program.endsAt)}</Text>
        <Text>{program.conditions}</Text>
        <PrimaryButton title="Lấy mã giới thiệu" disabled={busy} onPress={() => void update(program.id)} />
      </Card>)}
      <ReferralPageControls state={programs} empty="Hiện chưa có chương trình phù hợp với hợp đồng đang hiệu lực của bạn." />
      <Text style={hub.section}>Mã của tôi</Text>
      {!codes.loading && codes.items.map(code => <Card key={code.id}>
          <Text style={hub.section}>{code.program.title}</Text>
          <Text selectable>{code.code}</Text>
          <Text>{code.revokedAt ? 'Đã thu hồi' : code.usable ? 'Có thể chia sẻ mã' :
            Date.parse(code.program.endsAt) <= now ? 'Hết hạn' :
              code.program.status === 'APPROVED' ? 'Tạm thời không dùng được' : programStatusLabels[code.program.status]}</Text>
          {!code.revokedAt && <PrimaryButton title="Thu hồi mã" tone="ghost" disabled={busy} onPress={() =>
            actionAlert('Thu hồi mã giới thiệu', 'Mã này sẽ ngừng nhận lượt giới thiệu mới.', [
              { text: 'Quay lại', style: 'cancel' }, { text: 'Thu hồi', onPress: () => void update(code.programId, code.id) },
            ])} />}
      </Card>)}
      <ReferralPageControls state={codes} empty="Bạn chưa có mã giới thiệu." />
    </> : <>
      {!activity.loading && activity.items.map(item => <Card key={item.id}>
        <Text style={hub.section}>{item.title}</Text>
        <Text>{referralStatusLabels[item.status]}{item.reviewRequired ? ' · Đang đối soát' : ''}</Text>
        {item.amount !== null && <Text>Hoa hồng {formatVnd(Number(item.amount))}</Text>}
        {item.payout && <Text>Ngày chi {item.payout.paidOn.slice(0, 10)}</Text>}
      </Card>)}
      <ReferralPageControls state={activity} empty="Chưa có lượt giới thiệu nào." />
    </>}
  </ScrollView>;
}
