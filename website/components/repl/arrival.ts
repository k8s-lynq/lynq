/** A Playground session kept in this browser (use-session.ts). */
export const SESSION_KEY = 'lynq-playground-session-v1';

/**
 * The page is one static file that shows the example. A visitor with a saved session or a preset
 * link must not see it first, and the offer of their language must not push the page down later:
 * this runs before the first paint and marks <html>; global.css has the rules (data-hold,
 * data-offer). From hydration on, React sets the same state itself.
 *
 * It also keeps what the visitor does in the workspace before React is there, for replayEarly().
 */
export const arrivalScript = (presets: string[]) =>
  `(function(){var d=document.documentElement.dataset;try{var p=new URLSearchParams(location.search).get('preset');` +
  `if(p&&p!=='web'&&${JSON.stringify(presets)}.indexOf(p)>=0)d.hold='preset';else if(localStorage.getItem('${SESSION_KEY}'))d.hold='session'}catch(e){}` +
  `var l=navigator.languages||[navigator.language];for(var i=0;i<l.length;i++){var b=l[i].toLowerCase().split('-')[0];if(/^(en|ko|ja|zh|es|de|fr|pt)$/.test(b)){d.offer=b;break}}` +
  `var q=[],on=['click','input','submit'],r='[data-playground] ';function h(e){var t=e.target,y=e.type,s=r+(y==='click'?'button,'+r+'[type=checkbox]':y==='input'?'input:not([type=checkbox])':'form');` +
  `t=t.closest&&t.closest(s);if(!t)return;e.stopImmediatePropagation();if(y!=='input')e.preventDefault();if(y==='click')t.setAttribute('aria-busy','true');` +
  `var k=q.find(function(a){return a.target===t&&a.type===y});if(!k)q.push(k={target:t,type:y});k.value=t.value}` +
  `on.forEach(function(y){document.addEventListener(y,h,true)});window.lynqEarly=function(){on.forEach(function(y){document.removeEventListener(y,h,true)});return q}})()`;

type EarlyAction = { target: HTMLElement; type: 'click' | 'input' | 'submit'; value?: string };

/** Runs, in order, what the visitor did before React was there. */
export async function replayEarly() {
  const page = window as { lynqEarly?: () => EarlyAction[] };
  const actions = page.lynqEarly?.() ?? [];
  page.lynqEarly = undefined;
  for (const { target, type, value } of actions) {
    // Let React finish hydrating, and render each action before the next.
    await new Promise((done) => setTimeout(done));
    target.removeAttribute('aria-busy');
    if (type === 'click') target.click();
    else if (type === 'submit') (target as HTMLFormElement).requestSubmit();
    else {
      // React's own value setter would hide the change from onChange.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, value);
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
}
