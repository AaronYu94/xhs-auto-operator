/* Arrow-key navigation for native pressed-button view/filter groups. */
document.addEventListener('keydown',event=>{
 const button=event.target.closest('.tabs > button,.settings-nav > button');
 if(!button||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
 const group=button.parentElement;
 const buttons=[...group.querySelectorAll(':scope > button:not(:disabled)')];
 const current=buttons.indexOf(button);let next=current;
 if(event.key==='Home')next=0;
 else if(event.key==='End')next=buttons.length-1;
 else next=(current+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+buttons.length)%buttons.length;
 event.preventDefault();const selector=group.classList.contains('tabs')?'.tabs':'.settings-nav';
 buttons[next].click();document.querySelector(selector)?.querySelectorAll(':scope > button')[next]?.focus();
});
