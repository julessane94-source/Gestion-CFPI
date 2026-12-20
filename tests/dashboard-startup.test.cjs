const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('le tableau partagé initialise ses commandes sans accéder à un formulaire absent',()=>{
  const elements=new Map(),created=[],createdElements=[];
  const element=()=>({
    style:{},hidden:false,children:[],classList:{add(){},remove(){},toggle(){}},
    append(){},prepend(){},addEventListener(){},querySelector(){return element()}
  });
  const document={
    body:{prepend(node){created.push(node)}},
    createElement(){const node=element();createdElements.push(node);return node},
    querySelector(selector){
      // Ce formulaire existe seulement quand le chef ouvre la gestion des classes.
      if(selector==='#addClassForm')return null;
      if(!elements.has(selector))elements.set(selector,element());
      return elements.get(selector);
    },
    querySelectorAll(){return []}
  };
  const context=vm.createContext({
    document,window:{},remoteMode:true,$:s=>document.querySelector(s),
    renderPreview(){},addCourse(){},
    supabaseClient:{auth:{onAuthStateChange(){},getSession(){return {then(){}}}}}
  });
  vm.runInContext(fs.readFileSync('cloud.js','utf8'),context);
  assert.equal(created.length,1);
  assert.equal(document.querySelector('.app-shell').style.display,'none');
  const printButton=createdElements.find(node=>node.id==='printDashboardButton');
  assert.ok(printButton);
  assert.equal(typeof printButton.onclick,'function');
});
