/** Existing-account login feedback. Uses the console's modal, call and poll lifecycle. */
export const WINDOW_LOGIN_JS = String.raw`
  async function windowLogin(btn) {
    const here = Boolean(btn.dataset.here);
    const card = modal();
    const heading = el('h3', {}, '扫码登录小红书');
    card.appendChild(heading);
    const info = el('p', { class: 'muted' }, btn.dataset.account || '');
    card.appendChild(info);
    const step = el('p', { class: 'primary' }, '正在连接登录服务…');
    const img = el('img', { class: 'qr-img', alt: '登录二维码', hidden: '' });
    img.hidden = true;
    const status = el('p', { class: 'small', id: 'qr-status', role: 'status', 'aria-live': 'polite' }, '请稍候。');
    card.appendChild(step);
    card.appendChild(img);
    card.appendChild(status);
    card.appendChild(closeBtn());
    const clearQr = () => { img.hidden = true; img.removeAttribute('src'); };
    const show = (job) => {
      clearQr();
      if (!job) { step.textContent = '正在确认登录进度'; status.textContent = '暂未取得最新状态，系统会继续检查，无需重新扫码。'; return; }
      const phases = {
        waiting_confirmation: ['扫码已识别，请在手机上确认', '确认后系统会核验并保存登录状态。'],
        saving_session: ['正在核验并保存登录状态', '请保持窗口打开，无需再次扫码。'],
        checking_session: ['正在确认登录结果', '平台尚未返回确认结果，请留意手机上的提示。'],
        continuing_session: ['正在接续本次登录', '正在沿用本次授权核验身份，无需重新扫码。'],
        unsupported_site: ['正在识别登录站点', '尚未确认账号连接，请稍候。'],
      };
      if (Object.prototype.hasOwnProperty.call(phases, job.progress)) {
        [step.textContent, status.textContent] = phases[job.progress]; return;
      }
      const qr = job.qr;
      const security = job.progress === 'security_check' || qr && qr.stage === 'verify';
      const valid = qr && (qr.stage === 'login' || qr.stage === 'verify') &&
        typeof qr.image_data_url === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(qr.image_data_url);
      if (valid && (!security || qr.stage === 'verify')) {
        img.setAttribute('src', qr.image_data_url); img.hidden = false;
        step.textContent = security ? '需要额外身份验证' : '请扫码，并在手机上确认登录';
        status.textContent = security ? '请用同一部手机扫描当前验证码，完成后系统会继续核验。' : '二维码仅在此窗口显示。确认后请等待登录结果。';
      } else {
        step.textContent = security ? '需要额外身份验证' : '正在准备登录二维码';
        status.textContent = security ? '请检查手机上的验证提示；新的验证二维码就绪后会在这里显示。' : here ? '登录窗口已打开，二维码就绪后会显示在这里。' : '系统正在连接平台，请稍候。';
      }
    };
    const update = async (response, signal) => {
      if (!card.isConnected || signal && signal.aborted) return false;
      const job = response && response.job;
      if (job) {
        const site = job.site === 'rednote' ? 'Rednote' : '小红书';
        heading.textContent = '扫码登录' + site;
        img.setAttribute('alt', site + '登录二维码');
        info.textContent = (btn.dataset.account || '') + (job.state === 'running' && job.expires_at ? ' · 请在 ' + new Date(job.expires_at).toLocaleTimeString('zh-CN') + ' 前完成' : '');
      } else { info.textContent = btn.dataset.account || ''; }
      if (!job || job.state === 'running') { show(job); return true; }
      clearQr();
      if (job.state === 'failed') {
        const detail = typeof job.detail === 'string' ? job.detail : '';
        if (/^LOGIN_TIMEOUT:/.test(detail)) {
          step.textContent = '本次登录等待已结束';
          status.textContent = '尚未确认登录成功。若手机已确认，请先查看账号状态；需要重试时，关闭窗口后重新登录。';
        } else if (detail === 'login cancelled') {
          step.textContent = '本次登录已结束'; status.textContent = '登录操作已取消，原有账号资料保留。';
        } else {
          step.textContent = '暂未完成登录'; status.textContent = '系统未能确认这次登录。请关闭窗口后查看账号状态，再决定是否重试。';
        }
        return false;
      }
      if (job.state !== 'succeeded') { show(null); return true; }
      step.textContent = '正在核验账号连接';
      status.textContent = '扫码流程已完成，正在确认服务器可以使用本次登录。';
      if (response.confirmation === 'checking') return true;
      const synced = !response.confirmation && btn.dataset.syncUrl ? await call(btn.dataset.syncUrl, 'POST', {}, signal) : null;
      if (!card.isConnected || signal && signal.aborted) return false;
      if (response.confirmation === 'verified' || synced && synced.auth_state === 'authenticated') {
        step.textContent = '登录成功'; status.textContent = '账号连接已确认，正在刷新…';
        setTimeout(() => { if (card.isConnected) location.reload(); }, 1500);
      } else {
        step.textContent = '账号连接尚未确认'; status.textContent = '扫码流程已完成，请关闭窗口后查看账号状态。';
      }
      return false;
    };
    try {
      const data = await call(btn.dataset.url, 'POST', {});
      if (!card.isConnected || !await update(data)) return;
      poll(async (signal) => {
        try { return await update(await call(btn.dataset.statusUrl, 'POST', {}, signal), signal); }
        catch {
          if (!card.isConnected || signal.aborted) return false;
          clearQr(); step.textContent = '正在恢复状态连接';
          status.textContent = '暂时无法读取进度，系统会继续检查，无需重新扫码。'; return true;
        }
      }, 2000);
    } catch {
      if (!card.isConnected) return;
      clearQr(); step.textContent = '暂时无法准备登录';
      status.textContent = '登录服务暂未响应，请关闭窗口后查看账号状态，再决定是否重试。';
    }
  }
`;
