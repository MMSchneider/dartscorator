import json

from support import json_request


def php_reference(stack, endpoint):
    return stack.compose("exec", "-T", "web", "php", "php/" + endpoint, capture_output=True).stdout


def verify_node_preview(browser, origin, api, stack):
    assert json_request(api, "/api/health") == {"service": "dartscorator-core", "status": "ok"}
    version_path = "/php/version.php"
    runtime_path = "/php/runtime_config.php"
    version_reference = php_reference(stack, "version.php")
    runtime_reference = php_reference(stack, "runtime_config.php")
    for path, content_type, reference in (
        (version_path, "application/json", version_reference),
        (runtime_path, "application/javascript; charset=utf-8", runtime_reference),
    ):
        response = api.get(path)
        assert response.status == 200 and response.headers["content-type"] == content_type, response.text()
        assert response.text() == reference, (path, response.text(), reference)
        head = api.head(path)
        assert head.status == 200 and head.body() == b""

    version = json.loads(version_reference)["version"]
    prefix = "window.DartScoratorConfig = Object.freeze("
    runtime_config = json.loads(runtime_reference.removeprefix(prefix).removesuffix(");"))
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        for path in ("/", "/settings.html"):
            page.goto(path)
            page.wait_for_function(
                "version => document.querySelector('[data-app-version]')?.textContent === version",
                arg="v" + version,
            )
            config = page.evaluate("() => [window.DartScoratorConfig, Object.isFrozen(window.DartScoratorConfig)]")
            assert config == [runtime_config, True], config

    assert json_request(api, "/api/x01/checkout", params={"score": 161, "rule": "Double"}) == {
        "route": ["T20", "T17", "Bull"], "oneDartFinish": False,
    }
    assert json_request(api, "/api/x01/checkout", params={"score": "bad"}, status=400) == {
        "error": "score must be an integer from 0 to 701",
    }
    print("  Node preview matches PHP metadata, browser startup and shared checkout expectations", flush=True)
