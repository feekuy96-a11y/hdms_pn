import { bindPrivateSplitMedia } from "./split-endpoint-media.ts";

const request = new Request("https://isolated.invalid/");
const input = {direction:"forward",expectedRevision:1,value:{path:"fixture"},photos:{start:null,end:null}};

Deno.test("denial or verifier exception cannot call the split photo store", async () => {
  for (const authorize of [async () => false, async () => { throw Error("offline"); }]) {
    const api = bindPrivateSplitMedia({
      authorize,
      parseRoute() { throw Error("parsed before authorization"); },
      async save() { throw Error("write on denial"); },
      async read() { throw Error("read on denial"); },
    });
    if ((await api.submit(request,input)).status !== 403 ||
        (await api.photo(request,"forward",1,"start")).status !== 403) throw Error("unexpected access");
  }
});

Deno.test("save and read forward only the exact authorized direction, revision and slot", async () => {
  let writes = 0, reads = 0;
  const api = bindPrivateSplitMedia({
    authorize: async (_request, d) => d === "forward",
    parseRoute: value => value === input.value ? input.value : null,
    save: async (d, rev, route, photos) => {
      if (d !== "forward" || rev !== 1 || route !== input.value ||
          photos.start !== null || photos.end !== null) throw Error("wrong write scope");
      writes++;
      return {direction:d,revision:rev+1};
    },
    read: async (d, rev, slot) => {
      if (d !== "forward" || rev !== 2 || slot !== "end") throw Error("wrong read scope");
      reads++;
      return null;
    },
  });
  if ((await api.submit(request,input)).status !== 200 ||
      (await api.submit(request,{...input,direction:"reverse"})).status !== 403 ||
      (await api.submit(request,{...input,photos:{start:"not an image",end:null}})).status !== 400 ||
      (await api.photo(request,"forward",2,"end")).status !== 404 ||
      (await api.photo(request,"reverse",2,"end")).status !== 403 ||
      (await api.photo(request,"forward",2,"other")).status !== 400 ||
      writes !== 1 || reads !== 1) throw Error("wrong operation");
});
