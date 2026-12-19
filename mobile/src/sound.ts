// Chuông, giọng đọc tiếng Việt và giữ màn hình sáng khi app đang mở.

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as SecureStore from 'expo-secure-store';

export interface Prefs {
  sound: boolean;
  voice: boolean;
  awake: boolean;
}

const K_PREFS = 'mtbc.prefs';
export const DEFAULT_PREFS: Prefs = { sound: true, voice: true, awake: false };

export async function loadPrefs(): Promise<Prefs> {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse((await SecureStore.getItemAsync(K_PREFS)) ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

export async function savePrefs(p: Prefs) {
  await SecureStore.setItemAsync(K_PREFS, JSON.stringify(p));
}

let player: AudioPlayer | null = null;

export async function initAudio() {
  try {
    // Kêu cả khi gạt nút im lặng; nhạc đang mở (bản đồ, radio) được hạ nhỏ trong lúc báo.
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' });
  } catch {
    /* thiết bị không hỗ trợ */
  }
  if (!player) player = createAudioPlayer(require('../assets/chime.wav'));
}

export function chime() {
  if (!player) return;
  try {
    void player.seekTo(0);
    player.play();
  } catch {
    /* bỏ qua lỗi phát âm thanh */
  }
}

let viVoice: string | undefined;
let voicesLoaded = false;

async function loadVoice() {
  if (voicesLoaded) return;
  voicesLoaded = true;
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    const vi = voices.filter((v) => /^vi/i.test(v.language));
    vi.sort((a, b) => Number(b.quality === Speech.VoiceQuality.Enhanced) - Number(a.quality === Speech.VoiceQuality.Enhanced));
    viVoice = vi[0]?.identifier;
  } catch {
    /* dùng giọng mặc định */
  }
}

export async function hasVietnameseVoice() {
  await loadVoice();
  return !!viVoice;
}

export async function speak(text: string) {
  await loadVoice();
  Speech.speak(text, { language: 'vi-VN', voice: viVoice, rate: 1.0, useApplicationAudioSession: true });
}

export async function setKeepAwake(on: boolean) {
  try {
    if (on) await activateKeepAwakeAsync('mtbc');
    else await deactivateKeepAwake('mtbc');
  } catch {
    /* thiết bị không hỗ trợ */
  }
}
