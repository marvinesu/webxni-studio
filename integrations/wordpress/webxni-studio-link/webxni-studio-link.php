<?php
/**
 * Plugin Name: WebXNI Studio Link
 * Description: Apply owner-reviewed maintenance and consent settings from WebXNI Studio. No tracking is enabled on installation.
 * Version: 1.0.0
 * Requires at least: 6.4
 * Requires PHP: 8.1
 * License: GPL-2.0-or-later
 */
namespace WebXNI\Link;
defined('ABSPATH') || exit;

const KEY = 'webxni_studio_pairing';
const STATE = 'webxni_studio_policy';
const KEY_PATTERN = '/^wx1\.[a-z0-9-]{1,128}\.[a-zA-Z0-9_-]{43}$/D';

function token(): string {
    $code = defined('WEBXNI_PAIRING') ? WEBXNI_PAIRING : get_option(KEY, '');
    return is_string($code) && preg_match(KEY_PATTERN, $code) ? $code : '';
}
function host(): string {
    return strtolower((string) wp_parse_url(home_url('/'), PHP_URL_HOST));
}
function valid($p): bool {
    if (!is_array($p) || count($p) !== 3 || !is_bool($p['paused'] ?? null) || !array_key_exists('pauseOn', $p)) return false;
    $date = $p['pauseOn'];
    if ($date !== null && (!is_string($date) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $date, $m)
        || !checkdate((int)$m[2], (int)$m[3], (int)$m[1]))) return false;
    $tags = $p['tags'] ?? null;
    if (!is_array($tags) || count($tags) !== 4) return false;
    foreach (['analytics' => 'G-[A-Z0-9]{4,20}', 'ads' => 'AW-[0-9]{5,18}', 'clarity' => '[a-z0-9]{5,24}', 'meta' => '[0-9]{5,24}'] as $key => $pattern) {
        if (!is_string($tags[$key] ?? null) || !preg_match('/^(?:'.$pattern.')?$/D', $tags[$key])) return false;
    }
    return true;
}
function current_policy(): array {
    $state = json_decode((string)get_option(STATE, ''), true);
    if (is_array($state) && isset($state['version']) && preg_match('/^[a-f0-9]{64}$/D',$state['version'])
        && ($state['host'] ?? '') === host() && valid($state['policy'] ?? null)) return $state;
    return ['host'=>host(), 'version'=>'initial', 'policy'=>['paused'=>false, 'pauseOn'=>null,
        'tags'=>['analytics'=>'', 'ads'=>'', 'clarity'=>'', 'meta'=>'']]];
}
function reject(int $status=403): \WP_Error {
    return new \WP_Error('webxni_denied', 'Unavailable', ['status'=>$status]);
}
function authenticate(\WP_REST_Request $request) {
    $code = token();
    $raw = $request->get_body();
    $mac = (string)$request->get_header('x-webxni-signature');
    if (!$code || !is_ssl() || $request->get_method() !== 'POST' || !$request->is_json_content_type()
        || strlen($raw)>4096 || !hash_equals(hash_hmac('sha256',"wx-policy-in\n".$raw,$code), $mac)) return reject();
    $data = json_decode($raw,true);
    if (!is_array($data) || ($data['v'] ?? 0)!==1 || ($data['site'] ?? '')!==explode('.', $code)[1]
        || ($data['host'] ?? '')!==host() || !is_int($data['time'] ?? null) || abs(time()-$data['time'])>90
        || !preg_match('/^[a-zA-Z0-9_-]{24}$/D', $data['nonce'] ?? '')
        || !in_array($data['op'] ?? '', ['inspect','apply'], true)) return reject();
    return true;
}
function endpoint(\WP_REST_Request $request) {
    global $wpdb;
    $code = token();
    $data = json_decode($request->get_body(), true);
    if ($data['op']==='apply') {
        $old = get_option(STATE, '');
        $current = current_policy();
        if (!valid($data['policy'] ?? null) || !preg_match('/^[a-f0-9]{64}$/D', $data['version'] ?? '')
            || $current['version']===$data['version'] || $current['version']!==($data['base'] ?? null)) return reject(409);
        $json = wp_json_encode(['host'=>host(),'version'=>$data['version'],'policy'=>$data['policy']]);
        if (!$old) {
            if (!add_option(STATE, $json, '', false)) return reject(409);
        } else {
            // Compare the entire prior row atomically. Two approved edits based
            // on the same snapshot cannot overwrite one another.
            $result = $wpdb->update($wpdb->options, ['option_value'=>$json], ['option_name'=>STATE,'option_value'=>$old]);
            if ($result!==1) return reject(409);
            wp_cache_delete(STATE, 'options');
        }
    }
    $payload = base64_encode(wp_json_encode(array_merge(['v'=>1,'site'=>$data['site'],'nonce'=>$data['nonce'],
        'kind'=>'wordpress'],current_policy())));
    $response = new \WP_REST_Response(['payload'=>$payload,'mac'=>hash_hmac('sha256',"wx-policy-out\n".$payload,$code)]);
    $response->header('Cache-Control','private, no-store');
    return $response;
}
add_action('rest_api_init',static function() {
    register_rest_route('webxni/v1','/policy',['methods'=>'POST','permission_callback'=>__NAMESPACE__.'\\authenticate',
        'callback'=>__NAMESPACE__.'\\endpoint']);
});
function paused(): bool {
    if (!token()) return false;
    $policy = current_policy()['policy'];
    return $policy['paused'] || ($policy['pauseOn'] && $policy['pauseOn']<=gmdate('Y-m-d'));
}
add_filter('rest_pre_dispatch',static function($result, $server, $request){
    if ($request->get_route()!=='/webxni/v1/policy' && !is_user_logged_in() && paused()) return reject(503);
    return $result;
}, 1, 3);
add_action('template_redirect',static function(){
    if (is_admin() || !token()) return;
    if (!headers_sent()) header('X-WebXNI-Policy: '.current_policy()['version']);
    if (paused() && !current_user_can('manage_options')) {
        status_header(503);
        nocache_headers();
        header('Retry-After: 3600');
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Temporarily unavailable</title><main><h1>Temporarily unavailable</h1><p>Please try again later.</p></main></html>';
        exit;
    }
}, 0);
add_action('wp_enqueue_scripts',static function(){
    if (token() && !is_admin() && !is_user_logged_in() && array_filter(current_policy()['policy']['tags'])) {
        wp_enqueue_script('webxni-visitors', plugins_url('consent.js',__FILE__), [], '1.0.0', ['strategy'=>'defer','in_footer'=>true]);
    }
});
add_filter('script_loader_tag',static function($html,$handle){
    if ($handle!=='webxni-visitors') return $html;
    return str_replace('<script ', '<script data-wx-tags="'.esc_attr(base64_encode(wp_json_encode(current_policy()['policy']['tags']))).'" ', $html);
},10,2);

add_action('admin_menu',static function(){
    add_options_page('WebXNI Studio Link','WebXNI Studio','manage_options','webxni-studio',__NAMESPACE__.'\\settings');
});
function settings(): void {
    if (!current_user_can('manage_options')) return;
    $message='';
    if ($_SERVER['REQUEST_METHOD']==='POST' && !defined('WEBXNI_PAIRING')) {
        check_admin_referer('webxni_link');
        $value = trim((string)wp_unslash($_POST['webxni_code'] ?? ''));
        if (!is_ssl()) $message='Open this page over HTTPS before pairing.';
        elseif (!empty($_POST['webxni_remove'])) {
            delete_option(KEY);
            delete_option(STATE);
            $message='Disconnected. Maintenance and tracking from Studio have been cleared.';
        } elseif (preg_match(KEY_PATTERN,$value)) {
            update_option(KEY, $value, false);
            $message='Pairing key saved. Verify the connection in Studio.';
        } else $message='Use the complete pairing code generated by Studio.';
    }
    echo '<div class="wrap"><h1>WebXNI Studio Link</h1><p>'.esc_html($message).'</p>';
    echo '<p>'.esc_html(host()).' · '.(token()?'Pairing key installed':'Awaiting a pairing key').'</p>';
    echo '<p>Only use a code from the owner of this website. It allows approved maintenance and consent settings. Bypass any full-page cache and check the public site after each update.</p>';
    if (defined('WEBXNI_PAIRING')) echo '<p>Pairing is managed through wp-config.php.</p>';
    else {
        echo '<form method="post">';
        wp_nonce_field('webxni_link');
        echo '<label for="webxni-code">New pairing code</label> <input class="regular-text" id="webxni-code" type="password" name="webxni_code" autocomplete="new-password">';
        submit_button('Save pairing code');
        if (token()) submit_button('Disconnect and clear Studio settings', 'delete', 'webxni_remove');
        echo '</form>';
    }
    echo '</div>';
}
