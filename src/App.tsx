import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, BarChart3, Check, ChevronLeft, Download, Globe2, HeartPulse, Mail, Menu, Sparkles, X } from 'lucide-react'
import { FacebookDownloader } from './FacebookDownloader'

type ToolId = 'website-cost-calculator'|'facebook-downloader'
type Tool = { title:string; description:string; category:string; icon:'web'|'brand'|'doctor'|'download'; status?:string; id?:ToolId; cta?:string }
const tools: Tool[] = [
  { title:'Website Cost Calculator', description:'Get a realistic investment range, timeline and the right technology for your next website.', category:'Web & Product', icon:'web', id:'website-cost-calculator', cta:'Open calculator' },
  { title:'Facebook Video Downloader', description:'Paste a public video or reel link and save it as an HD MP4, or pull just the sound as MP3.', category:'Content & Media', icon:'download', id:'facebook-downloader', cta:'Open downloader' },
  { title:'Brand Health Score', description:'Measure clarity, consistency, trust and growth readiness across your brand.', category:'Brand Strategy', icon:'brand', status:'Coming next' },
  { title:'Doctor Digital Presence Score', description:'Find the gaps costing your practice patient trust, visibility and appointments.', category:'Healthcare Growth', icon:'doctor', status:'Coming next' },
]

const formats = [
  {id:'business',label:'Business website',base:65000,desc:'A polished company or service website'},
  {id:'ecommerce',label:'E-commerce store',base:105000,desc:'Products, payments and order management'},
  {id:'platform',label:'Web platform',base:175000,desc:'Accounts, dashboards and custom workflows'},
]
const featurePrices: Record<string,number> = { cms:18000, booking:24000, payment:28000, multilingual:22000, automation:35000 }
const featureLabels: Record<string,string> = { cms:'Easy content management', booking:'Booking or appointments', payment:'Online payment', multilingual:'Multiple languages', automation:'CRM & automation' }

function Icon({kind}:{kind:Tool['icon']}) { const C = kind==='web'?Globe2:kind==='brand'?BarChart3:kind==='download'?Download:HeartPulse; return <C size={23}/> }

const toolFromHash = ():ToolId|null => { const h = window.location.hash.slice(1); return h==='website-cost-calculator'||h==='facebook-downloader' ? h : null }

export function App(){
  const [menu,setMenu]=useState(false)
  const [active,setActive]=useState<ToolId|null>(toolFromHash)
  useEffect(()=>{ const onHash=()=>setActive(toolFromHash()); window.addEventListener('hashchange',onHash); return ()=>window.removeEventListener('hashchange',onHash) },[])
  const open=(id:ToolId)=>{ window.history.replaceState(null,'',`#${id}`); setActive(id); setMenu(false) }
  const closeTool=()=>{ window.history.replaceState(null,'',window.location.pathname+window.location.search); setActive(null) }
  return <>
    <header><a className="brand" href="#"><span className="brandmark">Y</span><span>YOLO <b>TOOLS</b></span></a><nav className={menu?'open':''}><a href="#tools">All tools</a><a href="#method">How it works</a><a href="https://theyolostudio.com">YOLO Studio</a><button className="navCta" onClick={()=>open('website-cost-calculator')}>Try a tool <ArrowRight size={16}/></button></nav><button className="menu" onClick={()=>setMenu(!menu)} aria-label="Menu">{menu?<X/>:<Menu/>}</button></header>
    <main>
      <section className="hero"><div className="eyebrow"><Sparkles size={14}/> Free tools for sharper decisions</div><h1>Know what to do<br/><em>before you spend.</em></h1><p>Practical business tools that turn uncertainty into a clear next move. Built for founders, marketers and ambitious teams.</p><div className="heroActions"><button className="primary" onClick={()=>open('website-cost-calculator')}>Calculate website cost <ArrowRight size={18}/></button><a href="#tools">Explore all tools</a></div><div className="proof"><span><Check/> Free to use</span><span><Check/> No sign-up to start</span><span><Check/> Actionable results</span></div>
        <div className="orb"><div className="score"><small>YOUR DECISION SCORE</small><strong>84</strong><span>Ready to move</span></div></div>
      </section>
      <section className="toolsSection" id="tools"><div className="sectionHead"><div><span className="kicker">THE TOOLKIT</span><h2>Small tools.<br/>Serious clarity.</h2></div><p>Each tool solves one focused business question and gives you a useful answer in minutes.</p></div><div className="toolGrid">{tools.map((tool,i)=><article className="toolCard" key={tool.title}><div className="toolTop"><span className="toolIcon"><Icon kind={tool.icon}/></span><span className="number">0{i+1}</span></div><span className="category">{tool.category}</span><h3>{tool.title}</h3><p>{tool.description}</p>{tool.status||!tool.id?<span className="soon">{tool.status}</span>:<button onClick={()=>open(tool.id!)}>{tool.cta} <ArrowRight size={17}/></button>}</article>)}</div></section>
      <section className="method" id="method"><div><span className="kicker">HOW IT WORKS</span><h2>From question to<br/><em>confident action.</em></h2></div><ol><li><b>01</b><span><strong>Choose your tool</strong>Start with the decision you need to make.</span></li><li><b>02</b><span><strong>Add the context</strong>Answer a few focused, jargon-free questions.</span></li><li><b>03</b><span><strong>Get your direction</strong>See the result instantly and email the full report.</span></li></ol></section>
      <section className="closing"><span className="kicker">BUILT BY THE YOLO STUDIO</span><h2>Better questions create<br/><em>better businesses.</em></h2><p>We turn brand, technology and growth problems into clear digital experiences.</p><a href="https://theyolostudio.com">Visit The YOLO Studio <ArrowRight size={18}/></a></section>
    </main><footer><div className="brand"><span className="brandmark">Y</span><span>YOLO <b>TOOLS</b></span></div><span>Useful thinking, made tangible.</span><small>© 2026 The YOLO Studio</small></footer>
    {active==='website-cost-calculator'&&<Calculator close={closeTool}/>}
    {active==='facebook-downloader'&&<FacebookDownloader close={closeTool}/>} 
  </>
}

function Calculator({close}:{close:()=>void}){
 const [step,setStep]=useState(1), [format,setFormat]=useState('business'), [pages,setPages]=useState(6), [features,setFeatures]=useState<string[]>([]), [timeline,setTimeline]=useState('standard'), [email,setEmail]=useState(''), [sent,setSent]=useState(false)
 const result=useMemo(()=>{const base=formats.find(x=>x.id===format)!.base; const extras=features.reduce((s,f)=>s+featurePrices[f],0); const pageCost=Math.max(0,pages-5)*4500; const rush=timeline==='rush'?1.25:1; const mid=(base+extras+pageCost)*rush; return {low:Math.round(mid*.88/1000)*1000,high:Math.round(mid*1.15/1000)*1000,weeks:timeline==='rush'?'3–5':'6–10'}},[format,pages,features,timeline])
 const toggle=(f:string)=>setFeatures(v=>v.includes(f)?v.filter(x=>x!==f):[...v,f])
 return <div className="modal"><div className="calc"><div className="calcHead"><div><span>YOLO TOOLS</span><strong>Website Cost Calculator</strong></div><button onClick={close}><X/></button></div><div className="progress"><i style={{width:`${step*25}%`}}/></div><div className="calcBody">{step===1&&<><span className="step">STEP 1 OF 4</span><h2>What are we building?</h2><p>Choose the closest fit. You can refine everything later.</p><div className="choices">{formats.map(x=><button className={format===x.id?'selected':''} onClick={()=>setFormat(x.id)} key={x.id}><span>{x.label}</span><small>{x.desc}</small>{format===x.id&&<Check/>}</button>)}</div></>}{step===2&&<><span className="step">STEP 2 OF 4</span><h2>What does it need to do?</h2><p>Select every feature that matters now.</p><div className="checks">{Object.entries(featureLabels).map(([id,label])=><label className={features.includes(id)?'checked':''} key={id}><input type="checkbox" checked={features.includes(id)} onChange={()=>toggle(id)}/><span>{label}</span><Check/></label>)}</div><label className="range"><span>Estimated pages <b>{pages}</b></span><input type="range" min="3" max="30" value={pages} onChange={e=>setPages(+e.target.value)}/></label></>}{step===3&&<><span className="step">STEP 3 OF 4</span><h2>How quickly do you need it?</h2><p>A compressed timeline usually needs a larger dedicated team.</p><div className="choices"><button className={timeline==='standard'?'selected':''} onClick={()=>setTimeline('standard')}><span>Standard timeline</span><small>Quality-focused delivery in 6–10 weeks</small></button><button className={timeline==='rush'?'selected':''} onClick={()=>setTimeline('rush')}><span>Priority delivery</span><small>Dedicated sprint team in 3–5 weeks</small></button></div></>}{step===4&&<div className="result"><span className="step">YOUR ESTIMATE</span><h2>BDT {result.low.toLocaleString()} – {result.high.toLocaleString()}</h2><p>A strategic estimate based on your selected scope. Final pricing follows a focused discovery session.</p><div className="resultMeta"><span><small>DELIVERY</small><b>{result.weeks} weeks</b></span><span><small>RECOMMENDED</small><b>{format==='ecommerce'?'Shopify / Custom':'Modern custom build'}</b></span></div>{sent?<div className="sent"><Check/><span><b>Report request saved</b>We will enable automatic delivery when email service launches.</span></div>:<form onSubmit={e=>{e.preventDefault();setSent(true)}}><label><Mail size={17}/><input required type="email" placeholder="Email for the detailed report" value={email} onChange={e=>setEmail(e.target.value)}/></label><button>Send my report <ArrowRight size={17}/></button></form>}<small className="privacy">No spam. Your details stay with The YOLO Studio.</small></div>}</div><div className="calcFoot">{step>1&&<button className="back" onClick={()=>setStep(step-1)}><ChevronLeft size={17}/> Back</button>}<span/>{step<4&&<button className="next" onClick={()=>setStep(step+1)}>Continue <ArrowRight size={17}/></button>}</div></div></div>
}
