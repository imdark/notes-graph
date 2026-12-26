import {
  type NotesGraphUserInfo,
  UserServiceExtension,
} from '@blocksuite/notesgraph/shared/services';
import type {
  AuthService,
  PublicUserService,
} from '@notesgraph/core/modules/cloud';
import {
  isDemoMode,
  maskAccountForDemo,
} from '@notesgraph/core/modules/demo-mode/demo-mode';
import { UserFriendlyError } from '@notesgraph/error';

export function patchUserExtensions(
  publicUserService: PublicUserService,
  authService: AuthService
) {
  return UserServiceExtension({
    // eslint-disable-next-line rxjs/finnish
    currentUserInfo$: authService.session.account$.map(raw => {
      const account = isDemoMode() ? maskAccountForDemo(raw) : raw;
      if (!account) {
        return null;
      }
      return {
        id: account.id,
        name: account.label,
        avatar: account.avatar,
        removed: false,
      } as NotesGraphUserInfo;
    }).signal,
    // eslint-disable-next-line rxjs/finnish
    userInfo$(id) {
      return publicUserService.publicUser$(id).signal;
    },
    // eslint-disable-next-line rxjs/finnish
    isLoading$(id) {
      return publicUserService.isLoading$(id).signal;
    },
    // eslint-disable-next-line rxjs/finnish
    error$(id) {
      return publicUserService.error$(id).selector(error => {
        if (error) {
          return UserFriendlyError.fromAny(error).name;
        } else {
          return null;
        }
      }).signal;
    },
    revalidateUserInfo(id) {
      publicUserService.revalidate(id);
    },
  });
}
