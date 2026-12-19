// Thông báo đẩy qua dịch vụ Expo: xin quyền, lấy mã thiết bị, nút "NHẬN CUỐC / Không nhận".

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';

export const RIDE_CATEGORY = 'ride';
/** Kênh thông báo Android; máy chủ gửi kèm channelId này (webapp/lib/tenant.mjs). */
export const RIDE_CHANNEL = 'rides';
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

/**
 * Android 8+: tiếng chuông, độ ưu tiên và rung đi theo kênh, không theo từng thông báo.
 * Android 13+: phải có kênh thì mới hiện được hộp xin quyền và lấy được mã thiết bị.
 * Lưu ý: sau khi tạo, Android không cho đổi chuông/độ ưu tiên của kênh nữa.
 */
async function setupAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(RIDE_CHANNEL, {
    name: 'Cuốc mới',
    description: 'Báo cuốc mới khớp từ khóa, kèm nút Nhận cuốc / Không nhận',
    importance: AndroidImportance.MAX,
    sound: 'chime.wav',
    enableVibrate: true,
    vibrationPattern: [0, 300, 150, 300],
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    showBadge: true,
  });
}

export async function setupCategories() {
  await setupAndroidChannel();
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
  try {
    await setupAndroidChannel(); // phải có trước khi xin quyền / lấy mã (Android 13+)
  } catch {
    /* vẫn thử xin quyền */
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') {
    return {
      error:
        Platform.OS === 'android'
          ? 'Chưa cho phép thông báo. Vào Cài đặt → Ứng dụng → MT BắtCuốc → Thông báo để bật.'
          : 'Chưa cho phép thông báo. Vào Cài đặt → Thông báo → MT BắtCuốc để bật.',
    };
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return { error: 'Bản app này chưa gắn với dự án EAS (thiếu projectId).' };
  try {
    const t = await Notifications.getExpoPushTokenAsync({ projectId });
    return { token: t.data };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (Platform.OS === 'android' && /firebase|fcm/i.test(msg)) {
      return { error: 'Bản app Android này chưa được cấu hình Firebase (google-services.json), nên chưa nhận được thông báo đẩy.' };
    }
    return { error: 'Không lấy được mã thông báo: ' + msg };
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
