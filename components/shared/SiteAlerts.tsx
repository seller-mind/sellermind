const SNIPPET = "(function(){\n  var E=\"https://alerts.saaslaunch.dev/report\";\n  var S=document.documentElement.getAttribute(\"data-alert-site\")||\"unknown\";\n  var N=0,T=0;\n  function K(){\n    if(T)return;\n    if(document.readyState!=='complete'){window.addEventListener('load',function(){K()},{once:true});return}\n    T=1;\n    setTimeout(function(){try{\n      var d=document.createElement(\"div\");\n      d.setAttribute(\"role\",\"status\");\n      d.textContent=\"Something went wrong. It has been logged and we are on it.\";\n      d.style.cssText=\"position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;background:#1A1410;color:#fff;padding:11px 18px;border-radius:10px;font:13px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.24);max-width:calc(100vw - 32px);opacity:0;transition:opacity .22s;pointer-events:none\";\n      document.body.appendChild(d);\n      requestAnimationFrame(function(){d.style.opacity=\"1\"});\n      setTimeout(function(){\n        d.style.opacity=\"0\";\n        setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d)},320);\n      },6000);\n    }catch(e){}},5000);\n  }\n  var Q=[],B=0,ACC={};
  function bd(a){
    var o=a.first,ks=[],i;
    for(i in a.codes)ks.push(i+" x"+a.codes[i]);
    if(ks.length>1||a.n>1)o.extra={codes:ks.join(" "),n:a.n};
    return JSON.stringify(o);
  }
  function D(){
    if(B||!Q.length)return;
    B=1;
    (function step(){
      if(!Q.length){B=0;return}
      var b=Q.shift();
      try{ fetch(E,{method:\"POST\",credentials:\"omit\",headers:{\"Content-Type\":\"application/json\"},body:b,keepalive:true}).catch(function(){try{if(navigator.sendBeacon)navigator.sendBeacon(E,new Blob([b],{type:\"application/json\"}))}catch(e){}}) }catch(e){}
      setTimeout(step,350);
    })();
  }
  function FL(k){
    var a=ACC[k];if(!a)return;ACC[k]=null;
    try{Q.push(bd(a));N++;D()}catch(e){}
  }
  function P(o){
    if(N>15)return;
    try{
      o.site=S;o.ua=navigator.userAgent;
      var k=(o.type||\"\")+\"|\"+(o.url||\"\");
      var m=String(o.message||\"\");
      var cd=\"other\",p0=m.indexOf(\"#\");
      if(p0>=0){var n2=0,j=p0+1;while(j<m.length&&m.charCodeAt(j)>=48&&m.charCodeAt(j)<=57){n2=n2*10+(m.charCodeAt(j)-48);j++}if(n2>0)cd=\"#\"+n2}
      var a=ACC[k];
      if(!a){a=ACC[k]={first:o,codes:{},n:0};setTimeout(function(){FL(k)},3000)}
      a.codes[cd]=(a.codes[cd]||0)+1;a.n++;
      if(o.type===\"error\"||o.type===\"promise\"||o.type===\"payment\")K();
    }catch(e){}
  }
  window.addEventListener(\"pagehide\",function(){
    try{for(var k in ACC){if(!ACC[k])continue;var b=bd(ACC[k]);ACC[k]=null;try{if(navigator.sendBeacon)navigator.sendBeacon(E,new Blob([b],{type:\"application/json\"}))}catch(e){}}}catch(e){}
  });
  window.addEventListener(\"error\",function(e){\n    var t=e.target;\n    if(t&&t!==window&&(t.tagName===\"IMG\"||t.tagName===\"SCRIPT\"||t.tagName===\"LINK\")){\n      P({type:\"resource\",message:\"failed to load \"+t.tagName+\" \"+String(t.src||t.href||\"\").slice(0,300),url:location.href});\n      return;\n    }\n    P({type:\"error\",message:String(e.message||\"script error\").slice(0,600),\n       stack:e.error&&e.error.stack?String(e.error.stack).slice(0,2500):\"\",url:location.href});\n  },true);\n  window.addEventListener(\"unhandledrejection\",function(e){\n    var r=e.reason;\n    P({type:\"promise\",message:String((r&&r.message)||r||\"unhandled rejection\").slice(0,600),\n       stack:r&&r.stack?String(r.stack).slice(0,2500):\"\",url:location.href});\n  });\n  var F=window.fetch;\n  if(F){window.fetch=function(){\n    var a=arguments,u=\"\";\n    try{u=typeof a[0]===\"string\"?a[0]:(a[0]&&a[0].url)||\"\"}catch(e){}\n    return F.apply(this,a).then(function(res){\n      try{if(res&&res.status>=400&&res.status!==451&&/checkout|billing|subscription|payment|dodo/i.test(u)){\n        P({type:\"payment\",message:\"HTTP \"+res.status+\" \"+String(u).slice(0,300),url:location.href});}}catch(e){}\n      return res;});\n  }}\n  window.reportIssue=function(note,email){\n    P({type:\"feedback\",message:\"user feedback\",note:String(note||\"\").slice(0,800),email:String(email||\"\"),url:location.href});\n  };\n})();";

export function SiteAlerts() {
  return <script dangerouslySetInnerHTML={{ __html: SNIPPET }} />;
}

declare global {
  interface Window {
    reportIssue?: (note: string, email?: string) => void;
  }
}
