using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Runtime.InteropServices;

internal class Desktop : Form {
    const string Origin="http://127.0.0.1:18946";
    const string Guide="https://github.com/astrazzy369/LingGanAI/blob/v0.5.0/docs/Windows.md";
    static readonly Color Ink=Color.FromArgb(14,21,32), Ice=Color.FromArgb(129,234,247), Slate=Color.FromArgb(31,45,62), Muted=Color.FromArgb(179,196,214);
    bool busy;
    readonly bool remove;
    Label status;
    ProgressBar bar;
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread] public static void Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        bool own;
        using(var mutex=new Mutex(true,@"Local\LingGanAICommunityDesktop",out own)) {
            if(!own){MessageBox.Show("灵感 AI 控制台已打开，请从任务栏切换到原窗口。","灵感 AI 社区版");return;}
            Application.Run(new Desktop(args.Length==1&&args[0]=="/uninstall"));
        }
    }
    public Desktop(bool uninstall) {
        remove=uninstall;
        Text="灵感 AI 社区版   /   Windows";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=Ink; ForeColor=Color.White;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.None;
        ClientSize=new Size(660,484);
        Setup.Report=(i,m)=>BeginInvoke(new Action(()=>{if(busy){bar.Value=Math.Max(0,Math.Min(100,i));status.Text=m;}}));
        FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
        Shown+=(s,e)=>{if(remove)RemovePage();else if(Setup.Installed)Launch();else Welcome();};
    }
    Label Copy(string text,int x,int y,int w,int h,int size,Color color,bool bold=false) {
        var item=new Label{Text=text,Location=new Point(x,y),Size=new Size(w,h),ForeColor=color,
            Font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel),
            UseMnemonic=false,TextAlign=ContentAlignment.MiddleLeft};
        Controls.Add(item);return item;
    }
    Button ActionButton(string text,int x,int y,int width,Action onClick,bool primary=false) {
        var b=new Button{Text=text,Location=new Point(x,y),Size=new Size(width,46),FlatStyle=FlatStyle.Flat,
            Font=new Font("Microsoft YaHei UI",15,FontStyle.Bold,GraphicsUnit.Pixel),
            Cursor=Cursors.Hand,BackColor=primary?Ice:Slate,ForeColor=primary?Ink:Color.White};
        b.FlatAppearance.BorderSize=0;
        b.Click+=(s,e)=>onClick();
        Controls.Add(b);return b;
    }
    void Header(string stage,string title,string body) {
        AcceptButton=null;
        while(Controls.Count>0)Controls[0].Dispose();
        Copy("灵感 AI    /    社区版     V0.5.0",38,24,405,32,16,Ice,true);
        Copy(stage,450,24,170,32,14,Muted,true).TextAlign=ContentAlignment.MiddleRight;
        Copy("",40,73,580,1,1,Slate).BackColor=Slate;
        Copy(title,37,91,590,50,29,Color.White,true);
        Copy(body,39,147,585,56,15,Muted);
    }
    void Row(string index,string head,string line,int y) {
        Copy(index,40,y,42,34,15,Ice,true);
        Copy(head,88,y,126,34,15,Color.White,true);
        Copy(line,214,y,407,34,14,Muted);
    }
    void Open(string url) {
        try {Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}
        catch {MessageBox.Show("请使用浏览器打开 "+url);}
    }
    void Help() {ActionButton("图文教程",40,398,128,()=>Open(Guide));}
    internal void Welcome() {
        Header("01   /   安装","在这台电脑上开始创作","一次安装工作台、无限画布和视频工具。只为当前用户安装，桌面会出现「灵感 AI 社区版」快捷方式。");
        Row("01","保持网络畅通","将从 Node.js、Gyan 和 npm 下载并校验组件。",220);
        Row("02","预留 3 GB","使用系统盘的个人应用目录，无需配置开发环境。",267);
        Row("03","先离线体验","无需 API Key，安装和首次启动不会提交生成任务。",314);
        Help();
        AcceptButton=ActionButton("一键安装并启动",380,398,240,Install,true);
    }
    void Install(){Work("正在安装社区版",()=>{Setup.Install();return Setup.Control("start");},Dashboard,Welcome);}
    void Launch(){Work("正在打开本机工作台",()=>Setup.Control("start"),Dashboard,Welcome);}
    void RemovePage() {
        Header("卸载","卸载灵感 AI 社区版","将停止这个安装目录的服务并移除程序和快捷方式。请先保存草稿，并等待运行中的任务结束。");
        Copy("本机账号、密钥、作品和备份将保留在个人应用目录。\n在同一 Windows 账号下重新安装时会恢复这些数据。",40,233,580,84,16,Ice);
        ActionButton("取消",40,398,120,Close);
        ActionButton("保留数据并卸载",380,398,240,()=>Work("正在卸载",()=>{Setup.Uninstall();return "";},v=>{MessageBox.Show("卸载完成。个人数据已保留。");Close();},RemovePage),true);
    }
    async void Work(string title,Func<string> run,Action<string> done,Action retry) {
        if(busy)return;
        busy=true;
        Header("本机服务",title,"请保持此窗口打开。准备时间取决于网络和磁盘速度。");
        status=Copy("正在检查本机环境…",40,242,580,44,16,Ice);
        bar=new ProgressBar {Location=new Point(41,298),Size=new Size(576,8),Style=ProgressBarStyle.Continuous,Value=1};
        Controls.Add(bar);
        try {
            string result=await Task.Run(run);
            busy=false;
            done(result);
        } catch(Exception e) {
            busy=false;
            Header("操作未完成","请检查后再试",e is IOException||e is UnauthorizedAccessException?e.Message:"请检查网络、系统盘空间和个人目录写入权限。");
            Copy("未自动重发任何生成请求。安装时若下载中断，重新安装即可重试。\n如果是首次启动失败，请查看图文教程中的常见问题。",40,230,580,90,15,Muted);
            Help();ActionButton("返回",420,398,200,retry,true);
        }
    }
    TextBox Field(string label,int y,bool secret) {
        Copy(label,40,y,120,34,15,Color.White,true);
        var b=new TextBox{Location=new Point(186,y+2),Width=432,MaxLength=secret?40:254,UseSystemPasswordChar=secret,
            Font=new Font("Microsoft YaHei UI",17,GraphicsUnit.Pixel),BackColor=Slate,ForeColor=Color.White,BorderStyle=BorderStyle.FixedSingle};
        Controls.Add(b);return b;
    }
    internal void Account() {
        Header("02   /   首次使用","创建本机管理员","这是这台电脑上的登录账号。填写常用邮箱，再设置一个 12–20 个字符的密码。初始化口令由控制台在本机传递。");
        var email=Field("管理员邮箱",213,false);
        var pwd=Field("登录密码",262,true);
        var confirm=Field("再输一次",311,true);
        var hint=Copy("",40,348,580,36,14,Color.LightSalmon);
        Help();
        AcceptButton=ActionButton("创建账号并去登录",380,398,240,()=>{
            if(!System.Text.RegularExpressions.Regex.IsMatch(email.Text.Trim(),@"^\S+@\S+\.\S+$")){hint.Text="请填写完整邮箱地址。";return;}
            if(pwd.Text.Length<12||pwd.Text.Length>20){hint.Text="密码请使用 12–20 个字符。";return;}
            if(pwd.Text!=confirm.Text){hint.Text="两次密码不同，请重新输入。";return;}
            string json=new JavaScriptSerializer().Serialize(new{email=email.Text.Trim(),password=pwd.Text});
            Work("正在创建本机账号",()=>Setup.Control("create",json),state=>{
                if(state=="INVALID"){MessageBox.Show("请核对邮箱和密码长度。");Account();return;}
                Dashboard(state);
                if(state.EndsWith("|READY"))Open(Origin+"/admin/login?setup=1");
            },Launch);
        },true);
        email.Focus();
    }
    void Command(string command){Work("正在更新本机服务",()=>Setup.Control(command),Dashboard,Launch);}
    internal void Dashboard(string state) {
        if(state=="STOPPED") {
            Header("已停止","本机服务已停止","浏览器可能还保留离线提示。点下方按钮即可重新启动，原有作品仍保存在这台电脑上。");
            Help();ActionButton("离线启动",380,398,240,Launch,true);return;
        }
        if(!state.StartsWith(Origin+"|"))throw new IOException("本机地址不匹配，请检查服务。");
        if(state.EndsWith("|NEW")){Account();return;}
        bool online=state.Contains("|ON|");
        Header(online?"已联网":"03   /   离线模式","工作台已就绪",online?"已允许调用模型。请留意服务商费用和使用上限。关闭浏览器或控制台后，后台服务仍会运行。":"登录后可先逛探索画廊、搭画布或配置 API。实际生成前再切换联网模式。关闭浏览器或控制台后，服务仍会运行。");
        ActionButton("打开工作台",40,223,184,()=>Open(Origin+"/"),true);
        ActionButton("API 与模型",238,223,184,()=>Open(Origin+"/app/settings/models"));
        ActionButton(online?"切换到离线":"切换到联网",436,223,184,()=>{
            if(MessageBox.Show(online?"即将重启，请确认已保存草稿。":"将重启服务并允许外部模型请求。排队任务可能恢复并产生费用，请先核对模型价格并保存草稿。","切换模式",MessageBoxButtons.OKCancel,MessageBoxIcon.Information,MessageBoxDefaultButton.Button2)==DialogResult.OK)
                Command(online?"restart --offline":"restart --online");
        });
        ActionButton("查看验证码",40,285,184,()=>Work("查询本机验证码",()=>Setup.Control("codes"),codes=>{Dashboard(state);MessageBox.Show(codes,"请勿转发验证码");},Launch));
        ActionButton("备份并停机",238,285,184,()=>{
            if(MessageBox.Show("将停止服务并把含私密信息的备份保存到本机。确认继续？","本地备份",MessageBoxButtons.OKCancel)==DialogResult.OK)
                Work("正在备份本机数据",()=>Setup.Control("backup --stop-first"),v=>{Dashboard(v);MessageBox.Show("已逐项校验并保存至 %LOCALAPPDATA%\\LingGanAI-Community\\app\\backups");},Launch);
        });
        ActionButton("停止服务",436,285,184,()=>Command("stop"));
        Copy("本机地址    "+Origin,40,350,530,32,14,Muted);
        Help();ActionButton("关闭控制台",436,398,184,Close);
    }
}
