"""安住一境的聲音（abide.js 用）：物理模態合成，不用任何錄音，沒有授權問題。

    python3 tools/abide/make-sounds.py [木魚 da|zhong|xiao] [引磬 qing|run|you]     （要 numpy、scipy、ffmpeg）

寫出 assets/abide/sit-end.mp3（木魚四聲由慢到快，再輕敲一聲引磬）與 bell.mp3（引磬一聲）。
"""
import sys
from pathlib import Path
import numpy as np, subprocess
from scipy.signal import fftconvolve, butter, sosfilt
SR=48000; rng=np.random.default_rng(7)
def modes(ms,dur,pulse):            # ms: (freq, amp, T60)；pulse: 敲擊時間（秒），越長越軟
    t=np.arange(int(dur*SR))/SR; y=np.zeros((2,len(t)))
    for f,a,T in ms:
        soft=1/(1+(2*f*pulse)**2)
        for ch in (0,1):
            y[ch]+=a*soft*np.exp(-6.91*t/T)*np.sin(2*np.pi*f*t+rng.uniform(-.35,.35)*ch)
    n=int(.0012*SR); y[:,:n]*=np.sin(np.linspace(0,np.pi/2,n))**2
    return y
def noise(dur,T,lo,hi):
    n=int(dur*SR); s=butter(2,[lo,hi],'band',fs=SR,output='sos')
    return sosfilt(s,rng.standard_normal((2,n)))*np.exp(-6.91*np.arange(n)/SR/T)
def add(b,s,at,g=1):
    i=int(at*SR); n=min(s.shape[1],b.shape[1]-i); b[:,i:i+n]+=g*s[:,:n]
def muyu(f,pulse,vel):              # 空腔的兩個主峰相距 1.15 倍，其上是木身的短音
    k=1+rng.uniform(-.004,.004); f=f*k; r=(420/f)**.35
    y=modes([(f,1,.19*r),(f*1.15,1,.19*r),(f*2.35,.22,.07),(f*3.6,.13,.045),(f*5.2,.08,.03)],.6,pulse/(.75+.25*vel))
    add(y,noise(.05,.018,f*1.5,min(f*9,9000)),0,.05*vel); return vel*y/np.abs(y).max()
def bell(f,T,beat,bright,pulse):    # 缽形的振動模態，每一個都成對、差零點幾到兩赫茲，餘音才會緩緩起伏
    R=[1,2.74,5.12,8.05,11.4]; A=[1,.62*bright,.42*bright,.16*bright,.06*bright]; D=[1,.55,.3,.16,.09]; ms=[]
    for r,a,d,b in zip(R,A,D,[1,1.7,2.3,3.1,4]):
        ms+=[(f*r-beat*b/2,a*.8,T*d),(f*r+beat*b/2,a*.2,T*d*.93)]
    y=modes(ms,T*1.02,pulse); add(y,noise(.03,.008,3000,11000),0,.012*bright); return y/np.abs(y).max()
def room(x,T=1.7,wet=.16):          # 小佛堂的殘響：越高的聲音散得越快
    n=int(T*SR); t=np.arange(n)/SR; ir=np.zeros((2,n))
    for lo,hi,k in((150,900,1),(900,3500,.75),(3500,9000,.42)):
        ir+=sosfilt(butter(2,[lo,hi],'band',fs=SR,output='sos'),rng.standard_normal((2,n)))*np.exp(-6.91*t/(T*k))
    ir[:,:int(.012*SR)]=0; ir/=np.sqrt((ir**2).sum(1,keepdims=True))
    return x+wet*np.stack([fftconvolve(x[c],ir[c])[:x.shape[1]] for c in(0,1)])
HIT=[0.05,1.55,2.55,3.55]; BELL=4.80     # 間隔 1.5、1、1 秒（40 → 60 BPM）；最後隔 1.25 秒再敲引磬
M={'da':(250,.0022),'zhong':(400,.0014),'xiao':(620,.0009)}
B={'qing':(1320,8.0,.7,.9,.0001),'run':(820,10.5,.55,.6,.0003),'you':(1040,14.0,.9,.75,.00015)}
def write(x,name,peak=None):
    n=int(1.5*SR); x[:,-n:]*=np.cos(np.linspace(0,np.pi/2,n))**2; x*=(peak or .7)/np.abs(x).max()
    subprocess.run(['ffmpeg','-y','-loglevel','error','-f','s16le','-ar',str(SR),'-ac','2','-i','-','-b:a','96k',name],input=(x.T*32767).astype('<i2').tobytes(),check=True)
if __name__=='__main__':
    m=sys.argv[1] if len(sys.argv)>1 else 'zhong'; b=sys.argv[2] if len(sys.argv)>2 else 'qing'
    out=Path(__file__).resolve().parents[2]/'assets'/'abide'; (f,p),(bf,T,bt,br,pl)=M[m],B[b]
    for name,at0 in (('sit-end.mp3',BELL),('bell.mp3',.02)):
        rng=np.random.default_rng(7); x=np.zeros((2,int((at0+T+.6)*SR)))
        if at0==BELL:
            for at,v in zip(HIT,(.8,.84,.9,.95)): add(x,muyu(f,p,v),at,.8)
        add(x,bell(bf,T,bt,br,pl),at0,.27); x=room(x)
        write(x,str(out/name),None if at0==BELL else .27)
