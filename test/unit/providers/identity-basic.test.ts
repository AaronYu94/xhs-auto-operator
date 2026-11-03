import {it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync('tools/rednote-compat/sessionidentity/probe.go', 'utf8');
const basic = /const identityBasicScript = `([\s\S]*?)`/.exec(source)![1];
const linkScript = /const LinkScript = `([\s\S]*?)`/.exec(source)![1];
const uid = '5a5ad21f4eacab4fe4b19852';
const otherUID = '6a5ad21f4eacab4fe4b19852';
const expected = `https://www.rednote.com/user/profile/${uid}`;
const own = {href: expected, textContent: '我'};
const info = {userId: uid, nickname: 'Own account', guest: false, redId: '123'};
const profile = {basicInfo: {nickname: 'Zero notes', redId: '123'}};

function read(user: unknown, options: {href?: string; target?: string; current?: boolean; links?: typeof own[]; feedLinks?: typeof own[]} = {}) {
  const href = options.href ?? (options.current ? 'https://www.rednote.com/' : expected);
  const context = {
    URL, expected: options.target ?? expected, current: options.current ?? false,
    location: {href, origin: new URL(href).origin},
    document: {querySelectorAll: (selector: string) => selector === '.main-container .user a[href]' ? (options.links ?? [own]) : (options.feedLinks ?? [])},
    window: {__INITIAL_STATE__: {user}},
  };
  return {basic: runInNewContext(`(${basic})(expected,current)`, context), link: runInNewContext(`(${linkScript})()`, context)};
}

it('reads matching authenticated current-user state on both actual sites without notes or profile state', () => {
  for (const host of ['www.rednote.com', 'www.xiaohongshu.com']) {
    const target = `https://${host}/user/profile/${uid}`;
    for (const value of [info, {value: info}, {_value: info}]) {
      const result = JSON.parse(read({userInfo: value}, {current: true, target, href: `https://${host}/explore`, links: [{...own, href: target}]}).basic);
      assert.equal(result.userId, uid);
      assert.equal(result.userBasicInfo.nickname, 'Own account');
      assert.deepEqual(result.feeds, []);
    }
  }
  const {userId: _, ...snake} = info;
  assert.equal(JSON.parse(read({userInfo: {...snake, user_id: uid}}, {current: true}).basic).userId, uid);
});

it('rejects guest and conflicting current-user IDs even when an own profile fallback exists', () => {
  for (const invalid of [{...info, guest: true}, {...info, userId: otherUID}, {...info, user_id: otherUID}, {...info, userId: 123}]) {
    for (const current of [true, false]) {
      assert.ok(JSON.parse(read({userInfo: invalid, userPageData: profile}, {current}).basic).identityError);
    }
  }
});

it('does not infer current identity from missing state, nickname, UID, public profile or feed authors', () => {
  for (const user of [undefined, {}, {userInfo: {...info, userId: undefined}}, {userInfo: {...info, nickname: ''}}, {userPageData: profile, notes: [{user: info}]}]) {
    assert.equal(read(user, {current: true}).basic, '');
  }
  const feedOnly = read({userInfo: info}, {current: true, links: [], feedLinks: [own]});
  assert.equal(feedOnly.basic, '');
  assert.equal(feedOnly.link, '');
});

it('requires a unique own navigation identity on the same allowlisted actual origin', () => {
  for (const options of [
    {href: 'https://evil.test/'},
    {href: 'https://www.xiaohongshu.com/explore'},
    {links: [{...own, href: expected.replace('www.rednote.com', 'evil.test')}]},
    {links: [{...own, href: expected.replace(uid, otherUID)}]},
    {links: [{...own, textContent: 'Public author'}]},
    {links: [own, {...own, href: expected.replace(uid, otherUID)}]},
    {href: 'https://evil.test/', target: expected.replace('www.rednote.com', 'evil.test'), links: [{...own, href: expected.replace('www.rednote.com', 'evil.test')}]},
    {href: expected},
  ]) {
    assert.equal(read({userInfo: info}, {current: true, ...options}).basic, '');
  }
});

it('fallback supports plain and Vue ref profile data without notes, on only the exact own URL', () => {
  for (const value of [profile, {value: profile}, {_value: profile}]) {
    const result = JSON.parse(read({userPageData: value}, {href: expected + '/?tab=note'}).basic);
    assert.equal(result.userBasicInfo.nickname, 'Zero notes');
    assert.equal(result.userId, uid);
    assert.deepEqual(result.feeds, []);
  }
  for (const href of [expected.replace(uid, otherUID), expected + '/different', expected.replace('www.rednote.com', 'evil.test')]) {
    assert.equal(read({userPageData: profile}, {href}).basic, '');
  }
  assert.ok(JSON.parse(read({userPageData: {basicInfo: {...profile.basicInfo, userId: otherUID}}}).basic).identityError);
});

it('accepts responsive sidebar duplicates only when every link resolves to the same own UID and origin', () => {
  const duplicates = [own, {...own, href: expected + '/?xsec_source=pc_user'}];
  for (const current of [true, false]) {
    const result = read({userInfo: {value: info}, userPageData: {value: profile}}, {current, links: duplicates});
    assert.equal(JSON.parse(result.basic).userId, uid);
    assert.equal(result.link, expected);
  }
  for (const conflicting of [
    {...own, href: expected.replace(uid, otherUID)},
    {...own, href: expected.replace('www.rednote.com', 'www.xiaohongshu.com')},
    {...own, href: expected + '/extra'},
  ]) {
    const result = read({userInfo: info}, {current: true, links: [own, conflicting]});
    assert.equal(result.basic, '');
    assert.equal(result.link, '');
  }
});

it('failure-only projection reports counts without identity values, URL queries, or raw page state', () => {
  const failure = /const identityFailureScript = `([\s\S]*?)`/.exec(source)![1];
  const secret = 'SECRET_MUST_NOT_LEAK';
  const links = [own, {...own, href: expected + '?token=' + secret}];
  const output = runInNewContext(`(${failure})()`, {
    URL, location: {origin: 'https://www.rednote.com', pathname: '/explore'},
    document: {readyState: 'complete', querySelectorAll: (selector: string) => selector === '.main-container .user a[href]' ? links : []},
    window: {__INITIAL_STATE__: {user: {userInfo: {...info, token: secret}}}},
  });
  assert.equal(output.includes(secret), false);
  assert.equal(output.includes(uid), false);
  assert.deepEqual(JSON.parse(output), {readyState: 'complete', origin: 'https://www.rednote.com', pathKind: 'explore', routeShape: '/explore', loginVisible: false, challengeVisible: false, errorVisible: false, ownLinks: 2, uniqueOwnUIDs: 1, foreignLinks: 0, invalidLinks: 0});
});


it('failure diagnostics identify visible login/challenge/error surfaces and redact route IDs', () => {
  const failure = /const identityFailureScript = `([\s\S]*?)`/.exec(source)![1];
  for (const [selector, field] of [['.login-container', 'loginVisible'], ['.captcha-modal-content', 'challengeVisible'], ['.access-wrapper, .error-wrapper, .not-found-wrapper, .blocked-wrapper', 'errorVisible']]) {
    const result = JSON.parse(runInNewContext(`(${failure})()`, {
      URL, location: {origin: 'https://www.xiaohongshu.com', pathname: '/website-login/error/SECRET_TOKEN/' + uid},
      document: {readyState: 'complete', querySelectorAll: (s: string) => s === selector ? [{getClientRects: () => [{}]}] : []},
    }));
    assert.equal(result.routeShape, '/website-login/error/[redacted]/[redacted]');
    assert.equal(result[field], true);
    assert.equal(result.pathKind, 'other');
    assert.equal(JSON.stringify(result).includes(uid), false);
    assert.equal(JSON.stringify(result).includes('SECRET_TOKEN'), false);
  }
  const hidden = JSON.parse(runInNewContext(`(${failure})()`, {
    URL, location: {origin: 'https://www.xiaohongshu.com', pathname: '/login'},
    document: {readyState: 'complete', querySelectorAll: (s: string) => s === '.login-container' ? [{getClientRects: () => []}] : []},
  }));
  assert.equal(hidden.loginVisible, false);
});
