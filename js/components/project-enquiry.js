(function () {
    'use strict';
    function mount(form) {
        function submit(event) {
            event.preventDefault();
            var fields = form.elements;
            var body = ['Name: ' + fields.name.value.trim(), 'Email: ' + fields.email.value.trim(), '', 'Project: ' + fields.brief.value.trim(), '', 'Timeline / budget: ' + fields.constraints.value.trim()].join('\r\n');
            window.location.href = 'mailto:hello@jayptl.me?subject=' + encodeURIComponent('Project enquiry') + '&body=' + encodeURIComponent(body);
            form.querySelector('.enquiry-status').textContent = 'Your email draft is ready to open. If your email app does not open, email hello@jayptl.me directly.';
        }
        form.addEventListener('submit', submit);
        return function () { form.removeEventListener('submit', submit); };
    }
    if (window.Mount) window.Mount.register('project-enquiry', { mount: mount });
})();
