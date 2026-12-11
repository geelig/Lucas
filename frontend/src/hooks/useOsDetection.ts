import { useCallback, useRef, useState } from 'react';
import { backend } from '../backend';
import type { Group, Snapshot } from '../types';
import type { OSDetectionState } from '../appTypes';
import { collectGroupScope, collectGroupTargets } from '../appHelpers';

interface OsDetectionOptions {
  snapshot: Snapshot;
  loadState: (announce?: boolean) => Promise<void>;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

/** Sequential per-group OS detection with cancellable progress state. */
export function useOsDetection({ snapshot, loadState, notify }: OsDetectionOptions) {
  const [osDetection, setOSDetection] = useState<OSDetectionState>();
  const osDetectionCancel = useRef(false);

  const detectGroupOperatingSystems = useCallback(async (group: Group) => {
    if (osDetection) return;
    const groupIds = collectGroupScope(snapshot.groups, group.id);
    const targets = collectGroupTargets(snapshot.profiles, groupIds);
    if (!targets.length) { notify('此分组没有可检测的连接', 'info'); return; }
    osDetectionCancel.current = false;
    let done = 0;
    let failed = 0;
    setOSDetection({ groupId: group.id, groupName: group.name, current: '准备检测', done, failed, total: targets.length, cancelling: false });
    for (const profile of targets) {
      if (osDetectionCancel.current) break;
      setOSDetection((current) => current ? { ...current, current: profile.name } : current);
      try { await backend.detectProfileOperatingSystem(profile); done += 1; }
      catch { failed += 1; }
      setOSDetection((current) => current ? { ...current, done, failed } : current);
    }
    await loadState();
    const cancelled = osDetectionCancel.current;
    setOSDetection(undefined);
    osDetectionCancel.current = false;
    notify(`检测${cancelled ? '已取消' : '完成'}：成功 ${done} 台，失败 ${failed} 台，未检测 ${targets.length - done - failed} 台`, failed ? 'info' : 'success');
  }, [osDetection, snapshot.groups, snapshot.profiles, loadState, notify]);

  return { osDetection, setOSDetection, osDetectionCancel, detectGroupOperatingSystems };
}
