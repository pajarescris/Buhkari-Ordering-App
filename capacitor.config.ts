import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.buhkarihouse.delivery',
  appName: 'BUHKARI HOUSE',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#141416',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
