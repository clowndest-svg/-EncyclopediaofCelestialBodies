    const cosmicAccount = (() => {
      const base = 'https://scientificexploration.art/cosmic-api/v1';
      let session = null;
      let generation = 0;
      let writes = 0;
      let mutationVersion = 0;
      let lastRefresh = 0;
      let refreshing = false;
      let pending = false;
      const expiredDrafts = new Map(); // Memory only, keyed by the server's canonical login name.

      function guestGet(key, fallback, strict = false) {
        try {
          const raw = window.cosmicDesktop?.readGuest ? window.cosmicDesktop.readGuest(key) : localStorage.getItem(key);
          if (raw === null) return fallback;
          if (typeof raw !== 'string') throw new Error(); // Desktop distinguishes a failed read from a missing file.
          const value = JSON.parse(raw);
          if (Array.isArray(fallback) && !Array.isArray(value)) throw new Error();
          return value;
        } catch {
          if (strict) throw new Error('无法读取本机数据，未覆盖原记录。');
          return fallback;
        }
      }

      function guestSet(key, value) {
        const raw = JSON.stringify(value);
        if (window.cosmicDesktop?.writeGuest) {
          if (!window.cosmicDesktop.writeGuest(key, raw)) throw new Error('无法写入本机存储。');
        } else localStorage.setItem(key, raw);
      }

      function updateGuestList(key, change) {
        const identity = generation;
        const update = () => {
          if (session || generation !== identity) throw new Error('账号已切换。');
          const next = change(guestGet(key, [], true));
          guestSet(key, next);
          return next;
        };
        // The native shells use a single window. On secure web origins serialize tabs as well.
        return globalThis.navigator?.locks ? navigator.locks.request(key, update) : update();
      }

      async function fetchAccount(path, { account = null, method = 'GET', data } = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const headers = { Accept: 'application/json' };
        if (account) headers.Authorization = 'Bearer ' + account.token;
        if (data !== undefined) headers['Content-Type'] = 'application/json';
        try {
          const response = await fetch(base + path, {
            method, headers, body: data === undefined ? undefined : JSON.stringify(data),
            credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal
          });
          const result = await response.json();
          if (!response.ok) throw Object.assign(new Error(result.error || '请求未能完成。'), { status: response.status });
          return result;
        } catch (error) {
          if (error.status) throw error;
          throw new Error('账号服务连接失败，请检查网络后重试。');
        } finally { clearTimeout(timer); }
      }

      async function request(path, options = {}) {
        const account = session;
        if (!account) throw new Error('请先登录。');
        const write = options.method && options.method !== 'GET';
        if (write) {
          writes++;
          mutationVersion++;
        }
        try {
          const result = await fetchAccount(path, { ...options, account });
          if (session !== account) throw new Error('账号已切换。');
          return result;
        } catch (error) {
          if (session === account && error.status === 401) {
            const draft = sbCaptureAccountDraft();
            if (draft) expiredDrafts.set(account.username, draft);
            useSession(null);
            showToast(draft ? '登录已过期。关闭应用前重新登录原账号可恢复沙盘草稿。' : '登录已过期，请重新登录。', 'amber');
          }
          throw error;
        } finally {
          if (write) writes--;
        }
      }

      function useSession(next) {
        generation++;
        session = next;
        lastRefresh = Date.now();
        applyBookIdentity(next?.profile);
        applySandboxIdentity(next?.profile, next && expiredDrafts.get(next.username));
        if (next) expiredDrafts.delete(next.username);
        document.getElementById('btn-cosmic-account').textContent = next ? '账号 ✓' : '账号';
        renderAccount();
      }

      async function refresh() {
        if (!session || refreshing || writes || Date.now() - lastRefresh < 5000) return;
        const version = mutationVersion;
        const identity = generation;
        refreshing = true;
        lastRefresh = Date.now();
        try {
          const profile = await request('/profile');
          if (generation !== identity || version !== mutationVersion || writes) return;
          session.profile = profile;
          applyBookProfile(profile);
          applySandboxProfile(profile);
        } catch {
          // A failed refresh leaves previously confirmed state available in this session.
        } finally { refreshing = false; }
      }

      function mark(kind, id, saved) {
        const data = kind === 'favorites' ? { saved } : undefined;
        return request('/' + kind + '/' + encodeURIComponent(id), { method: 'PUT', data });
      }

      function renderAccount() {
        const by = id => document.getElementById('cosmic-account-' + id);
        by('summary').textContent = session
          ? '已登录 ' + session.username + '。收藏、探索记录、成就与云端存档可在两端使用。退出前请保存正在编辑的沙盘。'
          : '登录后可同步收藏、探索记录、成就和沙盘存档。游客数据保存在本机。';
        by('form').hidden = !!session;
        by('logout').hidden = !session;
      }

      function bind() {
        const by = id => document.getElementById('cosmic-account-' + id);
        const dialog = by('dialog'), form = by('form'), status = by('status'), password = by('password');
        document.getElementById('btn-cosmic-account').onclick = () => {
          renderAccount();
          if (!pending) status.textContent = '';
          dialog.showModal();
        };
        by('close').onclick = () => dialog.close();
        dialog.addEventListener('close', () => { password.value = ''; });
        form.addEventListener('submit', async event => {
          event.preventDefault();
          if (pending || session) return;
          const action = event.submitter?.value === 'register' ? 'register' : 'login';
          const data = { username: by('name').value.trim(), password: password.value };
          pending = true;
          for (const button of form.querySelectorAll('button')) button.disabled = true;
          status.textContent = action === 'register' ? '正在注册…' : '正在登录…';
          try {
            const next = await fetchAccount('/' + action, { method: 'POST', data });
            useSession(next);
            form.reset();
            status.textContent = action === 'register' ? '注册成功，已登录。' : '登录成功。';
            if (!dialog.open) showToast('登录成功。');
          } catch (error) { status.textContent = error.message; }
          finally {
            pending = false;
            for (const button of form.querySelectorAll('button')) button.disabled = false;
          }
        });
        by('logout').onclick = async () => {
          if (pending || !session) return;
          const previous = session;
          pending = true;
          useSession(null);
          status.textContent = '已退出本机，正在关闭服务器会话…';
          try {
            await fetchAccount('/logout', { account: previous, method: 'POST' });
            status.textContent = '已退出账号，当前为游客。';
          } catch (error) {
            status.textContent = error.status === 401 ? '已退出账号，当前为游客。' : '已退出本机。断网时服务器会话将在到期后失效。';
          } finally { pending = false; }
        };
        renderAccount();
        window.addEventListener('focus', refresh);
        window.addEventListener('online', refresh);
      }

      return { bind, guestGet, guestSet, updateGuestList, mark, request, refresh, get active() { return !!session; }, get generation() { return generation; } };
    })();
