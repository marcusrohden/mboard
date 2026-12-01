import { otherProfileWithBoard } from '../../domain';
import type { ProfileStore } from '../ports';
import type { BoardFolderOwners } from '../setup/board-setup-service';

/** Answers board setup's questions about which profiles use which board folders, from the saved profiles. */
export function profileBoardFolderOwners(profiles: Pick<ProfileStore, 'load'>): BoardFolderOwners {
  return {
    otherOwnerOf: async (folder) => otherProfileWithBoard(await profiles.load(), folder)?.name ?? null,
    hasAnyBoardFolder: async () => (await profiles.load()).profiles.some((profile) => profile.boardPath !== null),
  };
}
