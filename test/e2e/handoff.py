import re, sys
from playwright.sync_api import sync_playwright
BASE='http://localhost:8765/index.html?net=local'
fails=[]
def check(c,m):
    print(('PASS ' if c else 'FAIL ')+m)
    if not c: fails.append(m)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':844}); ctx.route(re.compile(r'https://fonts.*'), lambda r: r.abort())
    errs=[]
    def page(who, hash=''):
        pg=ctx.new_page(); pg.on('pageerror', lambda e: errs.append(who+':'+str(e))); pg.goto(BASE+'&who='+who+hash); pg.wait_for_timeout(300); return pg
    H=page('h'); H.fill('#name-input','ホスト'); H.click('[data-act=create]'); H.wait_for_timeout(200)
    code=H.inner_text('[data-testid=room-code]').strip()
    A=page('a','#'+code); A.fill('#name-input','たろう'); A.click('[data-act=join-invite]')
    B=page('b','#'+code); B.fill('#name-input','はなこ'); B.click('[data-act=join-invite]')
    H.wait_for_timeout(1200)
    # one round with H as host, then back to lobby
    H.click('[data-act=random]'); H.click('[data-act=start]'); H.wait_for_timeout(300)
    check(H.locator('[data-testid=handoff]').count()==0, 'no handoff during game')
    H.click('[data-act=give-up]'); H.click('[data-act=confirm-yes]'); H.wait_for_timeout(300)
    H.click('[data-act=next]'); H.wait_for_timeout(300)
    # handoff to A
    H.locator('[data-testid=handoff] summary').click()
    H.locator('[data-act=handoff][data-pid]').first.click()  # first online player = たろう
    H.click('[data-act=confirm-yes]')
    A.wait_for_timeout(2500)
    check(A.locator('[data-testid=room-code]').inner_text().strip()==code, 'A keeps same room code')
    check(A.locator('[data-act=start]').count()==1, 'A now host lobby')
    check(H.locator('[data-testid=lobby-wait]').count()==1 and 'たろう' in H.inner_text('[data-testid=lobby-wait]'), 'old host is now player waiting for たろう')
    check(B.locator('[data-testid=lobby-wait]').count()==1 and 'たろう' in B.inner_text('[data-testid=lobby-wait]'), 'B follows new host')
    names=A.inner_text('[data-testid=players]')
    check('ホスト' in names and 'はなこ' in names, 'new host sees both players: '+names.replace('\n',' '))
    check(A.locator('[data-testid=players] li.on').count()==3, 'all online on new host')
    # play a round with A as host; H (now player) asks
    A.click('[data-act=numbers]'); A.click('[data-set=s01]'); A.click('[data-act=start]'); A.wait_for_timeout(500)
    first = 'あなたの番' in H.inner_text('[data-testid=turn-note]') and 'H' or ('あなたの番' in B.inner_text('[data-testid=turn-note]') and 'B' or None)
    check(first is not None, 'someone has turn: %s'%first)
    P = H if first=='H' else B
    P.fill('#q-input','好きな動物は？'); P.click('[data-act=send]'); A.wait_for_timeout(400)
    A.click('[data-act=panel-reveal]'); A.click('[data-act=pick][data-idx="0"]'); A.wait_for_timeout(500)
    check('ゴリラ' in H.inner_text('[data-testid=log]') and 'ゴリラ' in B.inner_text('[data-testid=log]'), 'players get answer from new host')
    for a in ['オムライス','右脳奉納なう']:
        check(a not in H.inner_html('#app'), 'old host screen has no hidden answer '+a)
    H.screenshot(path='shots/h-oldhost.png'); A.screenshot(path='shots/h-newhost.png', full_page=True)
    check(not errs, 'no errors %s'%errs)
    b.close()
print('FAILS',fails); sys.exit(1 if fails else 0)
