import { useLocalSearchParams } from 'expo-router';
import { Linking, ScrollView } from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { useFinanceReport } from '@/hooks/useFinanceReport';
import { actionAlert } from '@/lib/action-feedback';
import { campaignLocalTime } from '@/lib/campaigns';

type Notice = { title: string; body: string; createdAt: string };

export default function AdvertisementContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser } = useRental();
  const notice = useFinanceReport<Notice>('/v1/landlord/advertisement-contacts/' + encodeURIComponent(id),
    currentUser?.role === 'host' ? currentUser.id : undefined);
  const phone = /\nSố điện thoại · (0\d{8,10})$/.exec(notice.data?.body ?? '')?.[1];
  return <ScrollView contentContainerStyle={hub.page}>
    {notice.loading && <Text>Đang tải thông tin giới thiệu…</Text>}
    {!!notice.error && <Card><Text accessibilityRole="alert">{notice.error}</Text><PrimaryButton title="Thử lại" onPress={notice.reload} /></Card>}
    {notice.data && <Card>
      <Text accessibilityRole="header" style={hub.title}>{notice.data.title}</Text>
      <Text>{notice.data.body}</Text>
      <Text>Thời gian gửi · {campaignLocalTime(notice.data.createdAt)}</Text>
      {phone && <PrimaryButton title="Gọi người muốn thuê" onPress={() => void Linking.openURL('tel:' + phone)
        .catch(() => actionAlert('Chưa mở được cuộc gọi'))} />}
    </Card>}
  </ScrollView>;
}
