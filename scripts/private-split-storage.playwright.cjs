module.exports={
  testDir:"../tests/e2e",testMatch:"private-split-real-storage.spec.ts",workers:1,
  use:{baseURL:"http://127.0.0.1:31903",browserName:"chromium",serviceWorkers:"block",
    screenshot:"off",video:"off",trace:"off"},
  projects:[{name:"desktop",use:{viewport:{width:1280,height:840}}},
    {name:"touch",use:{viewport:{width:390,height:844},isMobile:true,hasTouch:true}}],
};
