using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Drawing;
using System.Text;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;

class Launcher : Form {
    static string folder=AppDomain.CurrentDomain.BaseDirectory;
    static string exe=Path.Combine(folder,"TingPu.exe");
    [DllImport("iphlpapi.dll")]
    static extern uint GetExtendedTcpTable(IntPtr table,ref int size,bool sorted,int family,int type,int reserved);
    // MIB_TCPTABLE_OWNER_PID, IPv4 listening sockets only.
    static int Lookup(int pid) {
        int size=0;
        GetExtendedTcpTable(IntPtr.Zero,ref size,false,2,3,0);
        IntPtr buf=Marshal.AllocHGlobal(size);
        try {
            if(GetExtendedTcpTable(buf,ref size,false,2,3,0)!=0) return 0;
            int count=Marshal.ReadInt32(buf);
            for(int i=0;i<count;i++) {
                int off=4+i*24;
                if(Marshal.ReadInt32(buf,off+20)==pid && Marshal.ReadInt32(buf,off+4)==0x0100007f)
                    return Marshal.ReadByte(buf,off+8)*256+Marshal.ReadByte(buf,off+9);
            }
        }finally{Marshal.FreeHGlobal(buf);}
        return 0;
    }
    static string Address(int port) {return "http://127.0.0.1:"+port+"/";}
    static bool Verify(int port) {
        if(port<1)return false;
        try {
            var req=(HttpWebRequest)WebRequest.Create(Address(port));
            req.Proxy=null; req.AllowAutoRedirect=false; req.Timeout=1800;req.ReadWriteTimeout=1800;
            using(var res=req.GetResponse())
            using(var reader=new StreamReader(res.GetResponseStream(),Encoding.UTF8)){
                string page=reader.ReadToEnd();
                return page.Contains("听谱 0.7") && page.Contains("id=\"separate\"");
            }
        }catch(WebException){return false;}
    }
    class Server {
        public int pid, port;
        public Server(int p,int n){pid=p;port=n;}
        public bool Alive() {return Lookup(pid)==port;}
    }
    static Server Ready(int pid) {
        int port=Lookup(pid);
        return Verify(port)?new Server(pid,port):null;
    }
    static Server Wait(Process p) {
        for(int i=0;i<120;i++) {
            if(p.HasExited)throw new Exception("听谱启动后已退出，请检查程序目录是否完整。");
            Server s=Ready(p.Id); if(s!=null)return s;
            Thread.Sleep(150);
        }
        throw new Exception("本地服务未能及时响应，请稍后重试。");
    }
    static Server Connect() {
        if(!File.Exists(exe))throw new Exception("请把启动器和 TingPu.exe 放在同一目录。");
        using(var mutex=new Mutex(false,@"Local\TingPu07Start")) {
            try {if(!mutex.WaitOne(22000))throw new Exception("听谱仍在启动，请稍后重试。");}
            catch(AbandonedMutexException){}
            try {
                foreach(var p in Process.GetProcessesByName("TingPu")){
                    using(p)try{
                        if(!String.Equals(p.MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase))continue;
                        Server s=Ready(p.Id);if(s!=null)return s;
                    }catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}
                }
                var start=new ProcessStartInfo(exe,"--no-browser"){WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true};
                // Share the existing library with 0.6, even when launching from a relocated checkout.
                var root=Path.GetFullPath(Path.Combine(folder,@"..\..\.."));
                if(String.IsNullOrEmpty(Environment.GetEnvironmentVariable("TINGPU_STUDY_DIR"))
                    && File.Exists(Path.Combine(root,"study_store.py"))
                    && String.Equals(Path.GetFullPath(folder).TrimEnd('\\'),Path.Combine(root,@"dist\v0.7\TingPu"),StringComparison.OrdinalIgnoreCase))
                    start.EnvironmentVariables["TINGPU_STUDY_DIR"]=Path.Combine(root,"学习资料","0.6");
                using(var p=Process.Start(start))return Wait(p);
            }finally{mutex.ReleaseMutex();}
        }
    }
    Label status=new Label(), detail=new Label();
    TextBox address=new TextBox();
    Button open=new Button(),copy=new Button();
    Server current;
    System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
    Launcher(){
        Text="听谱 0.7  ·  本地服务"; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=false; BackColor=Color.White;Font=new Font("Microsoft YaHei UI",10);
        AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize=new Size(464,205);
        status.SetBounds(22,17,425,34);status.Font=new Font(Font.FontFamily,14,FontStyle.Bold);
        status.ForeColor=Color.FromArgb(32,64,148);status.Text="正在连接本机的听谱…";
        address.SetBounds(24,62,415,33);address.ReadOnly=true;address.BackColor=Color.White;
        address.Font=new Font("Consolas",13);
        detail.SetBounds(22,99,425,44);detail.Text="正在检查 0.6 版服务和本地地址。";
        open.SetBounds(272,151,167,37);open.Text="在浏览器打开";open.BackColor=Color.FromArgb(40,68,175);
        open.ForeColor=Color.White;open.FlatStyle=FlatStyle.Flat;open.FlatAppearance.BorderSize=0;
        copy.SetBounds(139,151,120,37);copy.Text="复制地址";
        open.Enabled=copy.Enabled=false;
        Controls.AddRange(new Control[]{status,address,detail,open,copy});
        Shown+=delegate{Launch();};
        open.Click+=delegate{Launch();};
        copy.Click+=delegate{
            try{Clipboard.SetText(address.Text);detail.Text="地址已复制，可粘贴到浏览器地址栏打开。";}
            catch(ExternalException){address.Focus();address.SelectAll();detail.Text="请按 Ctrl+C 复制选中的地址。";}
        };
        timer.Interval=2500;
        timer.Tick+=delegate{
            if(current!=null&&!current.Alive()){
                timer.Stop();current=null;copy.Enabled=false;address.Clear();
                status.Text="本地服务已停止";detail.Text="点击下方按钮即可重新启动。";open.Text="重新启动";
            }
        };
        FormClosed+=delegate{timer.Dispose();};
    }
    async void Launch(){
        open.Enabled=copy.Enabled=false;timer.Stop();
        try{
            var s=await Task.Run(new Func<Server>(Connect));
            if(IsDisposed)return;
            current=s;address.Text=Address(s.port);status.Text="听谱 0.7 已在本机运行";
            open.Text="在浏览器打开";copy.Enabled=true;timer.Start();
            detail.Text="如果浏览器没有显示，请复制上方地址打开。\n关闭此窗口不会中断正在进行的扒谱。";
            try{Process.Start(new ProcessStartInfo(address.Text){UseShellExecute=true});}
            catch(Exception){detail.Text="未能打开默认浏览器，请复制上方地址到浏览器。";}
        }catch(Exception e){
            if(IsDisposed)return;
            address.Clear();status.Text="暂时无法打开听谱";detail.Text=e.Message;open.Text="重试";
        }finally{if(!IsDisposed)open.Enabled=true;}
    }
    [STAThread]
    static int Main(string[] args){
        if(args.Length==1&&args[0]=="--check"){
            Server s=Connect();Console.WriteLine(Address(s.port));return s.Alive()?0:1;
        }
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Launcher());return 0;
    }
}

