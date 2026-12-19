// Thông báo đẩy qua dịch vụ Expo: xin quyền, lấy mã thiết bị, nút "NHẬN CUỐC / Không nhận".

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';

export const RIDE_CATEGORY = 'ride';
export const ACTION_ACCEPT = 'accept';
export const ACTION_SKIP = 'skip';

// Khi app đang mở và đang nhận cuốc trực tiếp, app tự kêu chuông và hiện hộp hỏi,
// nên không hiện thêm thông báo của hệ thống cho khỏi trùng.
let liveInForeground = false;
export function setLiveInForeground(v: boolean) {
  liveInForeground = v;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: !liveInForeground,
    shouldShowList: true,
    shouldPlaySound: !liveInForeground,
    shouldSetBadge: false,
  }),
});

export async function setupCategories() {
  await Notifications.setNotificationCategoryAsync(RIDE_CATEGORY, [
    {
      identifier: ACTION_ACCEPT,
      buttonTitle: 'NHẬN CUỐC',
      // Mở app để chắc chắn lệnh nhận cuốc được gửi đi (iOS không chạy app khi đã tắt hẳn).
      options: { opensAppToForeground: true, isAuthenticationRequired: false, isDestructive: false },
    },
    {
      identifier: ACTION_SKIP,
      buttonTitle: 'Không nhận',
      options: { opensAppToForeground: false, isAuthenticationRequired: false, isDestructive: true },
    },
  ]);
}

export interface PushRegistration {
  token?: string;
  error?: string;
}

/** Xin quyền thông báo và lấy mã thiết bị của dịch vụ Expo. */
export async function getPushToken(ask: boolean): Promise<PushRegistration> {
  if (!Device.isDevice) return { error: 'Thông báo đẩy chỉ chạy trên điện thoại thật.' };
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') {
    return { error: 'Chưa cho phép thông báo. Vào Cài đặt → Thông báo → MT BắtCuốc để bật.' };
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return { error: 'Bản app này chưa gắn với dự án EAS (thiếu projectId).' };
  try {
    const t = await Notifications.getExpoPushTokenAsync({ projectId });
    return { token: t.data };
  } catch (e) {
    return { error: 'Không lấy được mã thông báo: ' + (e instanceof Error ? e.message : String(e)) };
  }
}

export interface RideResponse {
  key: string;
  action: 'accept' | 'skip' | 'open';
  rideId: string | null;
  pending: boolean;
}

export function parseResponse(r: Notifications.NotificationResponse): RideResponse {
  const data = (r.notification.request.content.data ?? {}) as { id?: unknown; pending?: unknown };
  const rideId = typeof data.id === 'string' ? data.id : null;
  const action =
    r.actionIdentifier === ACTION_ACCEPT ? 'accept' : r.actionIdentifier === ACTION_SKIP ? 'skip' : 'open';
  return {
    key: r.notification.request.identifier + ':' + r.actionIdentifier,
    action,
    rideId,
    pending: data.pending === true,
  };
}
