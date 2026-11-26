import {
  useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { request } from '@/lib/backend';
import type { PublicCampaign } from '@/lib/campaigns';
import type { Listing } from '@/lib/marketplace';
import { formatVnd } from '@/lib/format';
import { marketplaceEnabled } from '@/lib/marketplace';
import { backOrReplace } from '@/lib/navigation';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

export default function InquiryRequestScreen() {
  const { roomId, listingId, title, campaignId, showOffers, showReferrals } = useLocalSearchParams<{
    roomId: string; listingId?: string; title?: string; campaignId?: string; showOffers?: string; showReferrals?: string;
  }>();
  const user = useRental().currentUser;
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const muted = useThemeColor({}, 'muted');
  const [name, setName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [message, setMessage] = useState('');
  const [referral, setReferral] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [offerResult, setOfferResult] = useState<{ key: string; offers: PublicCampaign[]; error?: string }>();
  const [selected, setSelected] = useState(campaignId ?? '');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const { markSaved, markEdited } = useUnsavedChanges(!!(message || referral || name !== (user?.fullName ?? '') ||
    phone !== (user?.phone ?? '') || selected !== (campaignId ?? '')), busy);
  const submitting = useRef(false);
  const features = useBackendFeatures();
  const automatic = features?.promotionEngine === true && !!listingId && user?.role === 'tenant';
  const loadOffers = !!listingId && user?.role === 'tenant' && !!(automatic || showOffers || campaignId);
  const offerKey = JSON.stringify([user?.id, listingId, roomId, revision, automatic]);
  const currentOffers = loadOffers && offerResult?.key === offerKey ? offerResult : undefined;
  const offers = currentOffers?.offers ?? [];
  const offerError = currentOffers?.error;
  const loading = loadOffers && !currentOffers;
  const promotion = automatic ? offers[0] : offers.find(offer => offer.id === selected);
  const referralPrograms = features?.referralPrograms === true;
  const acceptsReferral = referralPrograms && !!listingId && !!showReferrals && user?.role === 'tenant';

  useEffect(() => {
    if (!loadOffers || !listingId) return;
    let active = true;
    const result = automatic
      ? request<{ roomId: string; promotion: PublicCampaign | null }>(`/v1/listings/${encodeURIComponent(listingId)}/promotion-quote`)
        .then(data => ({ roomId: data.roomId, campaigns: data.promotion ? [data.promotion] : [] }))
      : request<Listing>('/v1/public/listings/' + encodeURIComponent(listingId));
    void result.then(data => {
      if (!active) return;
      const offers = data.roomId === roomId ? (data.campaigns ?? []).filter(offer => offer.kind === 'PROMOTION') : [];
      setOfferResult({ key: offerKey, offers });
    }).catch(() => {
      if (active) setOfferResult({ key: offerKey, offers: [], error: 'Chưa tải được ưu đãi. Vui lòng kiểm tra kết nối và thử lại.' });
    });
    return () => { active = false; };
  }, [automatic, listingId, loadOffers, offerKey, roomId]);

  if (user && !['tenant', 'viewer'].includes(user.role)) {
    return <Text style={hub.page}>Chỉ người thuê hoặc người xem mới có thể gửi yêu cầu thuê phòng.</Text>;
  }

  async function submit() {
    if (submitting.current || sent) return;
    const referralCode = acceptsReferral ? referral.trim().toUpperCase() : '';
    if (referralCode && !/^[A-F0-9]{32}$/.test(referralCode)) {
      setError('Mã giới thiệu không hợp lệ. Kiểm tra mã hoặc để trống.');
      return;
    }
    if (automatic && (loading || !currentOffers || offerError)) {
      setError('Hãy kiểm tra ưu đãi hiện tại trước khi xác nhận gửi yêu cầu.');
      return;
    }
    if (!automatic && selected && (!promotion || loading || user?.role !== 'tenant')) {
      setError('Ưu đãi đã chọn không còn khả dụng. Hãy tải lại hoặc chọn không dùng ưu đãi.');
      return;
    }
    if (!roomId || name.trim().length < 2 || phone.trim().length < 7) {
      setError('Vui lòng nhập họ tên và số điện thoại hợp lệ.');
      return;
    }
    submitting.current = true;
    markEdited();
    setBusy(true);
    setError('');
    try {
      await request(user ? '/inquiries' : '/v1/public/inquiries', 'POST', {
        roomId,
        ...(listingId ? { listingId } : {}),
        ...(automatic ? { promotionConfirmed: true } : {}),
        ...(referralCode ? { referralCode } : {}),
        ...(promotion ? { promotion: {
          campaignId: promotion.id, approvedVersion: promotion.approvedVersion, originalRent: promotion.originalRent,
          ...(automatic ? { discountPeriods: promotion.discountPeriods, discountAmount: promotion.discountAmount } : {}),
        } } : {}),
        name: name.trim(),
        phone: phone.trim(),
        message: message.trim() || 'Tôi muốn thuê phòng và mong chủ trọ liên hệ để sắp xếp lịch xem phòng.',
      });
      markSaved();
      setSent(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Chưa gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (sent) return <ScrollView contentContainerStyle={hub.page}>
    <Card>
      <Text style={hub.section} accessibilityRole="alert">Đã gửi yêu cầu thuê</Text>
      <Text>Chủ trọ đã nhận được thông tin liên hệ của bạn để sắp xếp lịch xem phòng.</Text>
      {!!user && <PrimaryButton title="Xem yêu cầu thuê" onPress={() => router.replace('/requests')} />}
      <PrimaryButton title="Quay lại xem phòng" tone="ghost" onPress={() => backOrReplace(marketplaceEnabled ? '/find-room' : user ? '/(tabs)' : '/auth/login')} />
    </Card>
  </ScrollView>;

  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    <Text style={hub.title}>Gửi yêu cầu thuê</Text>
    <Text style={hub.subtitle}>{title ? `Phòng đăng tin: ${title}` : 'Điền thông tin để chủ trọ liên hệ và hẹn lịch xem phòng.'}</Text>
    <Card>
      <FieldLabel>Họ và tên</FieldLabel>
      <TextInput accessibilityLabel="Họ và tên liên hệ" value={name} onChangeText={setName} autoCapitalize="words" placeholder="Nguyễn Văn A" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border }]} />
      <FieldLabel>Số điện thoại</FieldLabel>
      <TextInput accessibilityLabel="Số điện thoại liên hệ" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0912345678" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border }]} />
      <FieldLabel>Lời nhắn (không bắt buộc)</FieldLabel>
      <TextInput accessibilityLabel="Lời nhắn chủ trọ" value={message} onChangeText={setMessage} multiline maxLength={1000} placeholder="Thời gian phù hợp để liên hệ…" placeholderTextColor={muted} style={[styles.input, styles.message, { backgroundColor: card, borderColor: border }]} />
      <Text style={{ color: muted, marginBottom: 12 }}>Chủ trọ sẽ nhận thông báo để chủ động liên hệ và sắp xếp lịch xem trọ.</Text>
      {loadOffers && <>
        <FieldLabel>{automatic ? 'Ưu đãi tốt nhất cho bạn' : 'Ưu đãi kỳ đầu'}</FieldLabel>
        {loading && <Text>Đang kiểm tra ưu đãi…</Text>}
        {offerError ? <Text accessibilityRole="alert">{offerError}</Text> : null}
        {!loading && !offerError && !promotion && (automatic
          ? <Text>Hiện chưa có ưu đãi phù hợp. Tiền thuê theo giá niêm yết.</Text>
          : !!selected && <Text>Ưu đãi đã chọn không còn khả dụng.</Text>)}
        {(offerError || (automatic ? !!error : selected && (!promotion || !!error))) && <PrimaryButton title="Tải lại ưu đãi" tone="ghost" disabled={busy || loading}
          onPress={() => { setError(''); setRevision(value => value + 1); }} />}
        {automatic && promotion && <Text>{promotion.title} · {formatVnd(Number(promotion.firstMonthRent))} mỗi kỳ trong {promotion.discountPeriods ?? 1} kỳ đầu
          {'\n'}Tổng giảm dự kiến {formatVnd(Number(promotion.estimatedSavings ?? promotion.discountAmount))}</Text>}
        {!automatic && offers.map(offer => <PrimaryButton key={offer.id}
          title={offer.title + ' · ' + formatVnd(Number(offer.firstMonthRent))}
          tone={offer.id === selected ? 'primary' : 'ghost'} disabled={busy || loading} onPress={() => { setSelected(offer.id); setError(''); }} />)}
        {!automatic && <PrimaryButton title="Không dùng ưu đãi" tone={!selected ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => { setSelected(''); setError(''); }} />}
        {promotion && <Text>Giá gốc {formatVnd(Number(promotion.originalRent))} · Giảm {formatVnd(Number(promotion.discountAmount))}
          {promotion.conditions ? '\n' + promotion.conditions : ''}</Text>}
      </>}
      {acceptsReferral && <>
        <FieldLabel>Mã giới thiệu (không bắt buộc)</FieldLabel>
        <TextInput accessibilityLabel="Mã giới thiệu" value={referral} onChangeText={setReferral}
          autoCapitalize="characters" autoCorrect={false} maxLength={36} editable={!busy}
          placeholder="Nhập mã bạn nhận được" placeholderTextColor={muted}
          style={[styles.input, { backgroundColor: card, borderColor: border }]} />
      </>}
      {!!error && <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text>}
      <PrimaryButton title={busy ? 'Đang gửi…' : 'Gửi yêu cầu cho chủ trọ'} disabled={busy || (automatic && (loading || !!offerError))} onPress={() => void submit()} />
    </Card>
  </ScrollView>;
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, color: '#17243B', marginBottom: 16 },
  message: { minHeight: 90, textAlignVertical: 'top' },
});
