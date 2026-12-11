var t=["plus","fx_pass"],r=["acorn",...t],o=n=>!!n&&!r.includes(n.kind)&&n.acorns!=null;var u=n=>n.flatMap(e=>r.includes(e.kind)?[e]:o(e)?[{...e,amount:e.acorns??0}]:[]);export{r as a,o as b,u as c};
