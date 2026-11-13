import {
  useEffect,
  useState } from 'react';
import { FlatList,
} from 'react-native';
import { Text } from './Themed';
import { Card } from './ui';
import { hub } from './RoomHub';
import { request } from '@/lib/backend';
import { formatVnd } from '@/lib/format';

type Month = { month: string; paidInvoices: number; amount: string };
export default function RevenueTotals() {
  const [months, setMonths] = useState<Month[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void request<Month[]>('/v1/landlord/statistics')
      .then((data) => {
        if (active) {
          setMonths(data);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <FlatList
      data={months}
      keyExtractor={(row) => row.month}
      contentContainerStyle={hub.page}
      refreshing={loading}
      onRefresh={() => {
        setLoading(true);
        setRevision((value) => value + 1);
      }}
      ListHeaderComponent={
        <>
          <Text style={hub.title}>Doanh thu đã thu</Text>
          <Text style={hub.subtitle}>
            Theo tháng nhận tiền ở các khu trọ của bạn.
          </Text>
          {error && <Text accessibilityRole="alert">{error}</Text>}
        </>
      }
      ListEmptyComponent={
        !loading && !error ? (
          <Text>Chưa có hóa đơn đã thanh toán.</Text>
        ) : undefined
      }
      renderItem={({ item }) => (
        <Card>
          <Text style={hub.section}>Tháng {item.month}</Text>
          <Text style={hub.price}>{formatVnd(Number(item.amount))}</Text>
          <Text>{item.paidInvoices} hóa đơn đã thu</Text>
        </Card>
      )}
    />
  );
}
