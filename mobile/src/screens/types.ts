import type { ApiClient } from '../api';

export type ScreenProps = {
  client: ApiClient;
  onExpired: () => void;
  active: boolean;
  offline: boolean;
};
