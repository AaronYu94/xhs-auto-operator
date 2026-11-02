/** Conversation-specific layout; inherits the shared workspace palette and control system. */
export const CONVERSATION_CSS = `
.content[data-page=conversations]:has(>.cv){display:flex;flex-direction:column;overflow:hidden;padding-bottom:0}
.content[data-page=conversations]:has(>.cv)>.banner{flex:none}
.cv{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0}
.cv>.view-tabs{flex:none;margin:0;width:100%;gap:24px;padding-bottom:0}
.cv .im{flex:1;height:auto;min-height:0;display:grid;grid-template-columns:272px minmax(0,1fr);border:0;border-radius:0;overflow:hidden;margin:0}
.cv .im-list{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--st-line);background:var(--st-surface-2);padding:0}
.cv .im-list-head{padding:20px 16px 12px;display:flex;justify-content:space-between;align-items:center;border:0;flex:none}
.cv .im-list-title{font-size:var(--st-fs-item);font-weight:600;display:flex;align-items:center;gap:8px}
.cv .im-list-title span{font-weight:400;color:var(--st-muted);font-size:var(--st-fs-meta)}
.cv-new-link{display:grid;place-items:center;width:28px;height:28px;border-radius:var(--st-r-control);color:var(--st-muted)}
.cv-new-link:hover{background:var(--st-hover);color:var(--st-text)}
.cv-new-link svg,.cv-search svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;flex:none}
.cv-search{display:flex;align-items:center;margin:0 16px 12px;border:1px solid var(--st-line);border-radius:var(--st-r-control);background:var(--st-surface);padding:0 9px;gap:7px;color:var(--st-muted)}
.app .cv-search input{border:0;box-shadow:none;min-width:0;height:32px;padding:0;background:transparent;width:100%;outline:none}
.cv-search:focus-within{outline:2px solid var(--st-primary-bg);outline-offset:2px}
.cv .im-tabs{display:flex;flex:none;margin:0 16px;gap:20px;justify-content:flex-start}
.cv .im-tab{display:inline-flex;gap:6px;align-items:center;white-space:nowrap;font-size:var(--st-fs-meta)}
.cv .im-tab span{font-variant-numeric:tabular-nums;color:var(--st-muted)}
.cv .im-people{flex:1;overflow-y:auto;padding:8px;min-height:0;scrollbar-width:thin;scrollbar-color:var(--st-line-strong) transparent}
.cv .im-person{padding:13px 10px;gap:10px;border-radius:var(--st-r-control);align-items:flex-start;min-height:88px;border:1px solid transparent;transition:background .15s ease}
.cv .im-person .avatar{width:30px;height:30px;flex:none;font-size:var(--st-fs-meta);margin-top:2px;background:var(--st-sunken)}
.cv .im-person:hover{background:var(--st-hover)}
.cv .im-person.is-open{background:var(--st-surface);border-color:var(--st-line-strong);box-shadow:none}
.cv .im-person-body{min-width:0;display:block;flex:1}
.cv .im-person-top{display:flex;align-items:baseline;gap:8px}
.cv .im-person-name{font-size:var(--st-fs-body);font-weight:550;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.cv .im-person-time{margin-left:auto;font-size:var(--st-fs-micro);color:var(--st-muted);white-space:nowrap}
.cv .im-person-preview{font-size:var(--st-fs-meta);line-height:1.6;margin:5px 0;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--st-text-2)}
.cv .im-person-foot{display:flex;gap:6px;align-items:center;font-size:var(--st-fs-micro);line-height:1.6;color:var(--st-muted)}
.cv-account-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.cv-state{display:inline-flex;gap:4px;align-items:center;white-space:nowrap;font-size:var(--st-fs-micro);font-weight:500;color:var(--st-muted)}
.cv-state::before{content:'';width:5px;height:5px;border-radius:50%;background:currentColor;flex:none}
.cv-state.is-attention{color:var(--st-warn)}.cv-state.is-danger{color:var(--st-bad)}.cv-state.is-pending{color:var(--st-primary-bg)}
.cv-list-footer{display:flex;justify-content:space-between;gap:10px;padding:14px 16px;border-top:1px solid var(--st-line);font-size:var(--st-fs-micro);color:var(--st-muted);flex:none}
.cv-list-footer a{color:var(--st-text-2);text-decoration:underline;text-underline-offset:3px}
.cv-list-empty{padding:28px 12px;color:var(--st-muted);font-size:var(--st-fs-meta);line-height:1.8}
.cv-list-empty strong{display:block;color:var(--st-text-2);font-weight:500;margin-bottom:6px}.cv-list-empty p{margin:0 0 12px}
.cv [hidden]{display:none!important}
.cv .im-main{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--st-surface);overflow:hidden}
.cv .im-head{display:flex;align-items:center;gap:12px;padding:20px 24px;border-bottom:1px solid var(--st-line);background:var(--st-surface);flex:none;min-height:80px}
.cv .im-head>.avatar{width:36px;height:36px;font-size:var(--st-fs-body);flex:none}
.cv .im-head-body{min-width:0;flex:1}
.cv .im-head-name{font-size:var(--st-fs-head);font-weight:600;display:flex;gap:8px;align-items:center;flex-wrap:wrap;line-height:1.5}
.cv .im-head-meta{font-size:var(--st-fs-meta);color:var(--st-muted);margin-top:3px;overflow-wrap:anywhere}
.cv .im-back{display:none}.cv-lead-link{margin-left:auto;flex:none}
.cv .im-handoff{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:13px 24px;background:var(--st-gold-soft);color:var(--st-gold-ink);border:0;border-bottom:1px solid var(--st-line);font-size:var(--st-fs-meta);flex:none;line-height:1.7}
.cv .im-handoff strong{font-weight:600}.cv .im-handoff p{margin:2px 0 0}.cv .im-handoff a{white-space:nowrap;font-weight:500;color:inherit;text-decoration:underline;text-underline-offset:3px}
.cv-context{flex:none;border-bottom:1px solid var(--st-line)}
.cv-context>summary{padding:11px 24px;font-size:var(--st-fs-meta);color:var(--st-text-2);cursor:pointer;list-style:none;display:flex;gap:10px;align-items:center}
.cv-context>summary::before,.cv-inbound>summary::before{content:' ';border:solid currentColor;border-width:0 1px 1px 0;width:5px;height:5px;transform:rotate(-45deg);margin-right:3px;transition:transform .15s}
.cv-context[open]>summary::before,.cv-inbound[open]>summary::before{transform:rotate(45deg)}
.cv-context>summary span{margin-left:auto;color:var(--st-muted);font-size:var(--st-fs-micro)}
.cv-context-body{padding:4px 24px 16px;max-height:200px;overflow:auto;font-size:var(--st-fs-meta)}
.cv-context-body .kv{display:grid;grid-template-columns:110px minmax(0,1fr)}.cv-appointments{border-top:1px solid var(--st-line);margin-top:12px;padding-top:12px}
.cv .im-thread{flex:1;min-height:120px;overflow-y:auto;padding:18px 28px;display:flex;flex-direction:column;gap:18px;scrollbar-width:thin;scrollbar-color:var(--st-line-strong) transparent}
.cv .im-day{display:flex;gap:14px;align-items:center;justify-content:center;font-size:var(--st-fs-micro);color:var(--st-muted);margin:0;flex:none}
.cv .im-day::before,.cv .im-day::after{content:'';height:1px;background:var(--st-line);flex:1;max-width:90px}.cv .im-day span{background:none}
.cv .im-msg{display:flex;max-width:88%;align-self:flex-start;gap:0;flex:none}.cv .im-msg.is-out{align-self:flex-end;flex-direction:row}
.cv .im-msg-body{min-width:0;max-width:65ch}.cv-message-by{font-size:var(--st-fs-micro);color:var(--st-muted);margin-bottom:6px}.is-out .cv-message-by{text-align:right}
.cv .im-bubble{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;font-size:var(--st-fs-body);padding:10px 14px;background:var(--st-surface-2);border:1px solid var(--st-line);border-radius:var(--st-r-surface);color:var(--st-text)}
.cv .is-out .im-bubble{background:var(--st-selected);border-color:transparent;color:var(--st-text);border-radius:var(--st-r-surface)}
.cv .im-msg-meta{font-size:var(--st-fs-micro);line-height:1.6;margin-top:6px;color:var(--st-muted)}.cv .is-out .im-msg-meta{text-align:right}
.cv .im-msg-meta .status{font-size:inherit;color:inherit}
.cv-waiting,.cv-thread-empty{font-size:var(--st-fs-meta);color:var(--st-muted);line-height:1.8;margin:16px 0;text-align:center}
.cv-thread-empty strong{color:var(--st-text-2);font-weight:500}
.cv-workbench{display:flex;flex-direction:column;min-height:0;border-top:1px solid var(--st-line);padding:0 24px;flex:none;max-height:62%;overflow:auto;background:var(--st-surface);scrollbar-width:thin}
.cv-reply-queue{min-height:0;overflow:visible;flex:none;scrollbar-width:thin}.cv-workbench-title{display:flex;justify-content:space-between;gap:12px;padding:14px 0 10px;font-size:var(--st-fs-meta);font-weight:550}.cv-workbench-title span:last-child{color:var(--st-muted);font-size:var(--st-fs-micro);font-weight:400}
.cv-draft{padding:0 0 12px}.cv-draft+ .cv-draft{border-top:1px solid var(--st-line);padding-top:12px}
.cv-draft>summary{display:flex;gap:10px;align-items:center;flex-wrap:wrap;list-style:none;cursor:pointer;font-size:var(--st-fs-meta);font-weight:500}
.cv-draft>summary time{font-size:var(--st-fs-micro);color:var(--st-muted);font-weight:400;margin-left:auto}
.cv-draft>summary::after{content:' ';border:solid var(--st-muted);border-width:0 1px 1px 0;width:5px;height:5px;transform:rotate(45deg);margin:0 2px}.cv-draft[open]>summary::after{transform:rotate(225deg)}
.cv-draft-body{padding-top:10px}.cv-draft-hint{font-size:var(--st-fs-micro);line-height:1.7;color:var(--st-muted);margin:0 0 8px}
.app .cv-draft textarea{min-height:144px;height:144px;resize:vertical;font-size:var(--st-fs-body);line-height:1.8;background:var(--st-surface);padding:10px 12px;width:100%;display:block}
.cv-draft-actions{position:sticky;bottom:0;background:var(--st-surface);z-index:1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding-top:10px}
.cv-send-notice{padding:10px 12px;background:var(--st-surface-2);border-radius:var(--st-r-control);font-size:var(--st-fs-meta);line-height:1.7;margin-bottom:10px;color:var(--st-text-2)}
.cv-send-notice strong{font-weight:550}.cv-send-notice p{margin:2px 0}.cv-send-notice a{display:inline-block;margin-top:2px;text-decoration:underline;text-underline-offset:3px;color:inherit}.cv-send-notice.is-failed{color:var(--st-bad)}.cv-send-notice.is-uncertain{color:var(--st-warn)}
.cv-reply-feedback{padding:10px 0;font-size:var(--st-fs-meta);line-height:1.7;color:var(--st-bad)}.cv-reply-feedback a{display:inline-block;text-decoration:underline;margin-left:6px}
.cv-edit-warning{font-size:var(--st-fs-micro);color:var(--st-warn);margin:8px 0 0;line-height:1.7}
.cv-manual-confirm{border-top:1px solid var(--st-line);padding-top:10px;margin-top:12px;font-size:var(--st-fs-meta);line-height:1.7}.cv-manual-confirm p{margin:0 0 8px}
.cv-inbound{flex:none;max-height:100%;overflow:auto;border-top:1px solid var(--st-line);padding:14px 0}.cv-inbound:first-child{border:0}
.cv-inbound>summary{display:flex;align-items:center;gap:8px;font-size:var(--st-fs-meta);font-weight:500;cursor:pointer;list-style:none}.cv-inbound>summary span{margin-left:auto;color:var(--st-muted);font-size:var(--st-fs-micro);font-weight:400}
.cv .im-compose{border:0;background:transparent;padding:12px 0 0;flex:none}.cv .im-compose-label{font-size:var(--st-fs-meta);font-weight:500;margin:0 0 8px;display:block}
.cv .im-compose textarea{min-height:78px;height:78px;line-height:1.7;resize:vertical}.cv .im-compose-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px}.cv .im-compose-foot>span{font-size:var(--st-fs-micro);color:var(--st-muted);line-height:1.7}
.cv-retired{font-size:var(--st-fs-meta);line-height:1.8;padding:14px 0;color:var(--st-muted)}.cv-retired summary{cursor:pointer;color:var(--st-text-2)}.cv-retired>div{border-top:1px solid var(--st-line);padding:10px 0}.cv-retired time{font-size:var(--st-fs-micro)}.cv-retired p{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}.cv-blocked{padding:20px 0;font-size:var(--st-fs-meta);line-height:1.8;color:var(--st-muted)}.cv-blocked strong{color:var(--st-text-2);font-weight:500}.cv-blocked p{margin:4px 0 12px}
.cv .cv-empty{justify-content:center;padding:40px clamp(24px,5vw,72px);overflow:auto}.cv-empty-content{max-width:460px;margin:0 auto}.cv-empty h2{font-size:var(--st-fs-page);font-weight:600;line-height:1.5;letter-spacing:-.02em;margin:0 0 14px;text-wrap:balance}.cv-empty-description{font-size:var(--st-fs-body);line-height:1.9;color:var(--st-muted);margin:0 0 24px}.cv-empty-actions{display:flex;gap:8px;flex-wrap:wrap}.cv-empty-note{border-top:1px solid var(--st-line);margin-top:48px;padding-top:20px;font-size:var(--st-fs-meta);line-height:1.9}.cv-empty-note strong{font-weight:500;color:var(--st-text-2)}.cv-empty-note p{margin:6px 0 0;color:var(--st-muted)}
.cv .cv-new-person{overflow:auto}.cv-new-body{padding:28px;max-width:720px;width:100%;margin:0 auto}.cv-new-body h3{font-size:var(--st-fs-head);margin-bottom:10px}.cv .im-compose-new .form-grid{grid-template-columns:1fr;gap:16px;margin-bottom:20px}.cv .im-compose-new label{font-size:var(--st-fs-meta)}.cv .im-compose-new textarea{height:128px}.cv .im-compose-new .im-compose-foot{align-items:flex-start;flex-wrap:wrap}
.cv-notifications{overflow:auto;display:block}.cv-notifications>.view-tabs{margin-bottom:20px}
@media(max-width:1100px) and (min-width:701px){.cv .im{grid-template-columns:240px minmax(0,1fr)}.cv .im-head{padding:16px}.cv-workbench{padding-inline:16px}.cv .im-thread{padding-inline:20px}.cv .im-handoff{padding-inline:16px}.cv .cv-empty{padding-inline:28px}}
@media(max-width:700px){
 .content[data-page=conversations]:has(>.cv){padding:12px 0 0}.content[data-page=conversations]:has(>.cv)>.banner{margin:0 12px 12px}.cv>.view-tabs{padding:0 16px;gap:20px;white-space:nowrap;flex-wrap:nowrap;overflow-x:auto}.cv .im{display:flex;flex-direction:column;min-height:0}.cv .im-list{flex:1;min-height:0;border:0}.cv .im:not(.has-open)>.im-main{display:none}.cv .im.has-open>.im-list{display:none}.cv .im.has-open>.im-main{flex:1;min-height:0;display:flex}.cv .im.is-empty>.im-list{display:none}.cv .im.is-empty>.im-main{display:flex;flex:1;padding:32px 24px;justify-content:flex-start}.cv .im.is-empty .cv-empty-content{padding-top:24px}.cv .im-head{padding:12px 16px;gap:10px;flex-wrap:wrap;min-height:76px}.cv .im-back{display:block;width:100%;font-size:var(--st-fs-meta);color:var(--st-muted);margin-bottom:2px}.cv .im-head-name{font-size:var(--st-fs-item)}.cv .im-head-meta{font-size:var(--st-fs-micro)}.cv .im-head>.avatar{width:30px;height:30px}.cv .cv-lead-link{height:30px;font-size:var(--st-fs-micro);padding:0}.cv .im-handoff{padding:10px 16px;gap:10px}.cv-context>summary{padding:10px 16px}.cv-context-body{padding-inline:16px}.cv .im-thread{padding:16px;gap:16px;min-height:100px}.cv .im-msg{max-width:94%}.cv-workbench{padding-inline:16px}.app .cv-draft textarea,.app .cv-search input{font-size:var(--st-fs-head)}.cv .im-compose textarea{font-size:var(--st-fs-head)}.cv .im-compose-foot{align-items:flex-start}.cv .im-compose-foot .btn{flex:none}.cv-draft-actions{gap:6px}.cv-draft-actions .btn{font-size:var(--st-fs-micro);padding-inline:8px}.cv-draft-actions .spacer{display:none}.cv-inbound>summary{flex-wrap:wrap}.cv-new-body{padding:24px 16px}.cv .im-list-head{padding-top:18px}.cv .im-person{min-height:92px}.cv .im-people:has(.cv-list-empty:only-child){display:block}
}
@media(prefers-reduced-motion:reduce){.cv *{transition:none!important}}
.cv-outreach{display:flex;flex-direction:column;gap:8px;padding:14px 0 12px}
.cv-outreach-head{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:var(--st-fs-meta);color:var(--st-muted)}
.cv-outreach textarea{min-height:144px;resize:vertical;font-size:var(--st-fs-item);line-height:1.75;background:var(--st-surface);padding:10px 12px;width:100%;display:block}
.cv-outreach textarea[readonly]{background:var(--st-surface-2)}
.cv-outreach .cv-quiet{border-color:transparent;color:var(--st-muted)}
.cv-outreach .cv-quiet:hover{color:var(--st-bad);background:var(--st-bad-soft)}
.cv-outreach [data-armed="1"]{border-color:var(--st-warn);color:var(--st-warn);background:var(--st-warn-soft)}
.cv-notifications .ntf-pane{border:1px solid var(--st-line);border-radius:var(--st-r-surface);overflow:hidden;background:var(--st-surface)}.cv-notifications .ntf-head{padding:16px;border-bottom:1px solid var(--st-line)}.cv-notifications .ntf-list{padding:0 16px;min-height:220px}.cv-notifications .ntf-pane .empty{border:0}.cv .view-tabs .im-tab{min-height:44px;display:inline-flex;align-items:center;gap:6px}.cv-review-position{display:flex;justify-content:space-between;align-items:center;gap:16px;flex:none;padding:10px 24px;border-bottom:1px solid var(--st-line);font-size:var(--st-fs-meta);color:var(--st-muted)}.cv-review-position a{color:var(--st-primary);text-decoration:underline;text-underline-offset:3px}.cv-draft-actions .btn,.cv-manual-confirm .btn{min-height:44px;white-space:nowrap}.unified-console .cv .cv-draft-actions .btn,.unified-console .cv .cv-manual-confirm .btn{min-height:44px;height:auto;white-space:nowrap}.cv-draft-actions [data-conversation-action=approve]{min-width:154px}.cv-outreach [data-outreach-action=send]{order:5}.cv-outreach [data-outreach-action=cancel]{order:4}.cv-outreach [data-outreach-action=mark-sent]{order:3}.cv-outreach .spacer{display:none}.cv-workbench textarea{flex:none}.cv-outreach{flex:none}.cv .im-list .im-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-inline:12px}.cv .im-list .im-tabs .im-tab{display:flex;align-items:center;justify-content:center;gap:4px;padding-inline:2px;white-space:nowrap}.cv .im-list{width:100%}

.cv-batch{padding:12px;border-bottom:1px solid var(--border);max-height:60vh;overflow:auto}.cv-batch summary{cursor:pointer;font-weight:600}.cv-batch-item{display:grid;grid-template-columns:20px 1fr;gap:8px;padding:12px 0;border-bottom:1px solid var(--border);font-size:12px}.cv-batch-item [data-batch-result],.cv-batch-item a{grid-column:2}.cv-batch-item[data-completed] [data-batch-description]{display:none}.cv-batch [data-batch-feedback]{padding:12px 0}.cv-batch [hidden]{display:none!important}
`;
