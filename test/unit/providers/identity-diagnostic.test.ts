import {it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync('tools/rednote-compat/diagnose-identity/main.go', 'utf8');
const projection = /const shapeScript = `([\s\S]*?)`/.exec(source)![1];
const navigation = /const ownPathScript = `([\s\S]*?)`/.exec(source)![1];
const uid = '5a5ad21f4eacab4fe4b19852';
const origin = 'https://www.xiaohongshu.com';
const ownPath = '/user/profile/' + uid;
const secret = 'SECRET_MUST_NOT_BE_PRINTED';

function context(href = origin + '/explore') {
  const info = {userId: uid, nickname: 'Own account', guest: false, token: secret};
  const link = {href: origin + ownPath + '?xsec_token=' + secret, textContent: '我'};
  return {
    URL, origin, uid, location: {href, origin: new URL(href).origin},
    document: {querySelectorAll: () => [link]},
    window: {__INITIAL_STATE__: {user: {userInfo: {value: info}, userPageData: {_value: {basicInfo: {nickname: 'Own account', xsecToken: secret}, feeds: [{text: secret}]}}}, token: secret}},
  };
}

it('identity diagnostic emits only bounded shape and selected primitive projections', () => {
  const output = runInNewContext(`(${projection})(origin,uid)`, context());
  assert.equal(output.includes(secret), false);
  const data = JSON.parse(output);
  assert.equal(data.userInfo.value.identity.userId, uid);
  assert.equal(data.userInfo.value.identity.nickname, 'Own account');
  assert.equal(data.userInfo.value.identity.guest, false);
  assert.deepEqual(data.sidebarLinks, [{sameOrigin: true, path: ownPath, matchesExpectedUID: true}]);
  assert.equal(data.basicInfo._value.plain.identity.nickname, 'Own account');
  assert.equal(runInNewContext(`(${navigation})(origin,uid)`, context()), ownPath);
});

it('diagnostic redacts foreign origins and unknown paths and refuses foreign navigation', () => {
  const foreign = context('https://foreign.example/path?token=' + secret);
  const data = JSON.parse(runInNewContext(`(${projection})(origin,uid)`, foreign));
  assert.deepEqual(data, {origin: '[other origin]', sameOrigin: false, path: '[other path]'});
  assert.equal(runInNewContext(`(${navigation})(origin,uid)`, foreign), '');
});

it('diagnostic navigation accepts identical responsive links and rejects conflicting own identities', () => {
  const own = {href: origin + ownPath, textContent: '我'};
  for (const links of [[own, {...own, href: own.href + '/?xsec_source=pc_user'}], [own, own]]) {
    const ctx = context();
    ctx.document.querySelectorAll = () => links;
    assert.equal(runInNewContext(`(${navigation})(origin,uid)`, ctx), ownPath);
  }
  for (const href of [origin + '/user/profile/6a5ad21f4eacab4fe4b19852', 'https://www.rednote.com' + ownPath, own.href + '/extra']) {
    const ctx = context();
    ctx.document.querySelectorAll = () => [own, {...own, href}];
    assert.equal(runInNewContext(`(${navigation})(origin,uid)`, ctx), '');
  }
});
