    let sbPendingCloudSave = null;
    let sbDefaultUniverse = null;

    function applySandboxProfile(profile) {
      const stored = profile?.achievements ?? cosmicAccount.guestGet('cosmic-sb-ach', []);
      const earned = new Set(Array.isArray(stored) ? stored : []);
      sb.achievements = new Set(SB_ACHIEVEMENTS.map(item => item.id).filter(id => earned.has(id)));
      sbRenderAchievements();
    }

    function sbCaptureAccountDraft() {
      if (!sb.inited || sb.nextUniverse === sbDefaultUniverse) return null;
      let universe = sb.nextUniverse;
      try { universe ??= sbSerializeUniverse(); } catch { universe = sbPendingCloudSave?.data; }
      return universe ? { universe, pending: sbPendingCloudSave, name: sb$('sb-save-name').value } : null;
    }

    function applySandboxIdentity(profile, draft) {
      if (sb.open) closeSandbox2();
      sb.saveListTicket = (sb.saveListTicket || 0) + 1;
      sb.saveLoadTicket = (sb.saveLoadTicket || 0) + 1;
      sbPendingCloudSave = draft?.pending ?? null;
      sbAchievementsInFlight.clear();
      sbAchievementRetryAt = 0;
      sb$('sb-saves-list').replaceChildren();
      sb$('sb-save-name').value = draft?.name ?? '';
      sb$('sb-save-btn').textContent = sbPendingCloudSave ? '重试上次保存' : '保存';
      sb$('sb-save-btn').disabled = false;
      sb$('sb-toast').hidden = true;
      sb$('sb-ach-pop').hidden = true;
      sbSwitchLeftTab('spawn');
      sbSetMobilePanel('');
      if (sb.inited) {
        sbClearAll();
        sbSelectBody(null);
        sb.followBody = null;
        sb.customTemplate = null;
        sb.spawnId = 'earth';
        sb.launchMode = 'orbit';
        sb$('sb-custom-import').hidden = true;
        sb$('sb-import-name').textContent = '';
        sb$('sb-import-meta').textContent = '';
        window._sbSetTool?.('select');
        sb.nextUniverse = draft?.universe ?? sbDefaultUniverse;
      }
      applySandboxProfile(profile);
    }

    function sbLocalSaves() {
      const data = cosmicAccount.guestGet('cosmic-sb-saves', [], true);
      return Array.isArray(data) ? data.filter(item => item && typeof item.id === 'string' && item.data) : [];
    }

    function sbNewSaveId() {
      if (crypto.randomUUID) return crypto.randomUUID();
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }

    async function sbSaveRequest(path, scope, method = 'GET', data) {
      if (scope === 'cloud') return cosmicAccount.request('/saves' + path, { method, data });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const options = { method, signal: controller.signal };
      if (data !== undefined) {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(data);
      }
      try {
        const response = await fetch('/api/sandbox/saves' + path, options);
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error || '本机存档请求失败。'), { status: response.status });
        return result;
      } finally { clearTimeout(timer); }
    }

    async function sbRefreshSaves() {
      const box = sb$('sb-saves-list');
      if (!box) return;
      const ticket = sb.saveListTicket = (sb.saveListTicket || 0) + 1;
      const scope = cosmicAccount.active ? 'cloud' : window.cosmicDesktop?.isDesktop ? 'desktop' : 'local';
      const note = document.createElement('p');
      note.className = 'sb-muted';
      note.textContent = scope === 'cloud' ? '正在读取账号存档…' : '正在读取本机游客存档…';
      box.replaceChildren(note);
      let list;
      try {
        list = scope === 'local' ? sbLocalSaves() : (await sbSaveRequest('', scope)).saves;
      } catch (error) {
        if (ticket === sb.saveListTicket) note.textContent = '读取存档失败。' + error.message;
        return;
      }
      if (ticket !== sb.saveListTicket) return;
      note.textContent = scope === 'cloud' ? '当前账号的云端存档' : '本设备的游客存档';
      if (!list.length) note.textContent += ' · 暂无存档';
      for (const item of list) {
        const row = document.createElement('div');
        const description = document.createElement('div');
        const name = document.createElement('strong');
        const meta = document.createElement('small');
        const buttons = document.createElement('div');
        const load = document.createElement('button');
        const remove = document.createElement('button');
        row.className = 'sb-save-row';
        name.textContent = item.name || '我的宇宙';
        meta.textContent = (item.body_count ?? item.data?.bodies?.length ?? 0) + ' 颗天体';
        description.append(name, meta);
        load.className = 'sb-mini-btn';
        load.textContent = '载入';
        remove.className = 'sb-mini-btn sb-danger';
        remove.textContent = '删除';
        const path = '/' + encodeURIComponent(item.id);
        load.onclick = async () => {
          if (ticket !== sb.saveListTicket) return;
          const scene = sb.sceneVersion || 0;
          const request = sb.saveLoadTicket = (sb.saveLoadTicket || 0) + 1;
          load.disabled = true;
          try {
            const payload = scope === 'local' ? item.data : (await sbSaveRequest(path, scope)).data;
            if (!sb.open || ticket !== sb.saveListTicket || request !== sb.saveLoadTicket || scene !== (sb.sceneVersion || 0)) return;
            sbApplyUniverse(payload);
            sbToast('已载入「' + item.name + '」，恢复全部模拟参数。');
          } catch (error) {
            if (ticket === sb.saveListTicket) sbToast('读取存档失败，当前宇宙未被清空。' + error.message);
          } finally { load.disabled = false; }
        };
        remove.onclick = async () => {
          if (ticket !== sb.saveListTicket) return;
          remove.disabled = true;
          try {
            if (scope === 'local') await cosmicAccount.updateGuestList('cosmic-sb-saves', saves => saves.filter(save => save?.id !== item.id));
            else await sbSaveRequest(path, scope, 'DELETE');
            if (ticket === sb.saveListTicket) {
              sbToast('存档已删除。');
              await sbRefreshSaves();
            }
          } catch (error) {
            if (ticket === sb.saveListTicket) sbToast('删除未确认。' + error.message);
          } finally { remove.disabled = false; }
        };
        buttons.append(load, remove);
        row.append(description, buttons);
        box.append(row);
      }
    }

    async function sbSaveUniverse() {
      const input = sb$('sb-save-name');
      const button = sb$('sb-save-btn');
      if (button.disabled) return;
      const identity = cosmicAccount.generation;
      const scope = cosmicAccount.active ? 'cloud' : window.cosmicDesktop?.isDesktop ? 'desktop' : 'local';
      button.disabled = true;
      try {
        const name = input.value.trim() || '我的宇宙 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const save = sbPendingCloudSave ?? { id: sbNewSaveId(), name, preset: sb.preset, data: normalizeSandboxUniverse(sbSerializeUniverse()) };
        if (scope === 'cloud') sbPendingCloudSave = save;
        if (scope === 'local') {
          await cosmicAccount.updateGuestList('cosmic-sb-saves', list => {
            if (list.length >= 30) throw new Error('本机存档已满，请先删除部分旧存档。');
            return [{ ...save, body_count: save.data.bodies.length }, ...list];
          });
        } else await sbSaveRequest('', scope, 'POST', save);
        if (identity !== cosmicAccount.generation) return;
        sbPendingCloudSave = null;
        button.textContent = '保存';
        sbToast((scope === 'cloud' ? '已保存到账号：' : '已保存到本机：') + '「' + save.name + '」');
        input.value = '';
        await sbRefreshSaves();
      } catch (error) {
        if (identity !== cosmicAccount.generation) return;
        const retry = sbPendingCloudSave && (!error.status || error.status >= 500 || error.status === 429);
        if (!retry) sbPendingCloudSave = null;
        button.textContent = retry ? '重试上次保存' : '保存';
        sbToast((retry ? '云端保存结果未确认。可以重试同一份存档。' : '保存失败。') + error.message);
      } finally {
        if (identity === cosmicAccount.generation) button.disabled = false;
      }
    }
